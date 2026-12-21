from __future__ import annotations

import json
import re
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.desk.config import get_settings
from app.desk.models import Agent, DesktopTask, DesktopTaskStatus, DesktopTaskStep, Organization, utcnow
from app.desk.services.computer_use import claude_next_action
from app.desk.services.llm import LLMProvider


HUMAN_HINTS = (
    "эцп",
    "электронн",
    "подпись",
    "пароль",
    "смс",
    "код подтверж",
    "банк-клиент",
    "2fa",
    "двухфактор",
    "подтвердите",
    "вручную",
    "токен",
    "криптопро",
    "rutoken",
)

# Клики без reasoning: с рассуждением grok-4.7 думает минуту-две.
VISION_MODEL = "grok-4.7"

DEPT_CONTEXT = {
    "accounting": "Сфера бухгалтерия. Решения только по скриншоту и цели.",
    "sales": "Сфера продажи. Решения только по скриншоту и цели.",
    "digital": "Сфера digital. Решения только по скриншоту и цели.",
    "general": "Общий Windows computer-use. Решения только по скриншоту и цели.",
}


def _needs_human(text: str) -> bool:
    t = (text or "").lower()
    return any(h in t for h in HUMAN_HINTS)


def _extract_phones(text: str) -> list[str]:
    """Номера из цели: полные и варианты для поля +7 (без ведущей 8/7)."""
    digits_only = re.sub(r"\D", "", text or "")
    found: list[str] = []
    for m in re.finditer(r"(?:\+?7|8)?9\d{9}", digits_only):
        raw = m.group(0)
        if raw not in found:
            found.append(raw)
    for m in re.finditer(r"(?<!\d)(?:8|\+?7)?9\d{9}(?!\d)", re.sub(r"[\s\-\(\)]", "", text or "")):
        raw = re.sub(r"\D", "", m.group(0))
        if raw and raw not in found:
            found.append(raw)
    variants: list[str] = []
    for p in found:
        if p not in variants:
            variants.append(p)
        if len(p) == 11 and p[0] in "87":
            ten = p[1:]
            if ten not in variants:
                variants.append(ten)
        if len(p) == 10 and p[0] == "9" and p not in variants:
            variants.append(p)
    return variants


async def add_step(
    db: AsyncSession,
    task: DesktopTask,
    *,
    kind: str,
    title: str,
    detail: str = "",
    payload: dict | None = None,
) -> DesktopTaskStep:
    from sqlalchemy import func, select

    n = (
        await db.execute(
            select(func.count()).select_from(DesktopTaskStep).where(DesktopTaskStep.task_id == task.id)
        )
    ).scalar() or 0
    step = DesktopTaskStep(
        task_id=task.id,
        org_id=task.org_id,
        step_index=int(n),
        kind=kind,
        title=title,
        detail=detail,
        payload=payload or {},
    )
    db.add(step)
    task.updated_at = utcnow()
    await db.flush()
    return step


def _parse_plan(raw: str) -> list[dict[str, Any]]:
    text = (raw or "").strip()
    m = re.search(r"\[[\s\S]*\]", text)
    if m:
        try:
            data = json.loads(m.group(0))
            if isinstance(data, list):
                out = []
                for i, item in enumerate(data):
                    if isinstance(item, str):
                        out.append(
                            {
                                "id": i + 1,
                                "action": "goal",
                                "detail": item,
                                "needs_human": _needs_human(item),
                            }
                        )
                    elif isinstance(item, dict):
                        detail = str(item.get("detail") or item.get("step") or item.get("title") or "")
                        out.append(
                            {
                                "id": int(item.get("id") or i + 1),
                                "action": str(item.get("action") or "goal"),
                                "detail": detail,
                                "needs_human": bool(item.get("needs_human")) or _needs_human(detail),
                            }
                        )
                return out
        except json.JSONDecodeError:
            pass
    lines = [ln.strip(" -•\t") for ln in text.splitlines() if ln.strip()]
    return [
        {"id": i + 1, "action": "goal", "detail": ln, "needs_human": _needs_human(ln)}
        for i, ln in enumerate(lines[:6])
    ]


def _cap_wait(value: Any, default: int = 200) -> int:
    try:
        n = int(value if value is not None else default)
    except (TypeError, ValueError):
        n = default
    return max(0, min(n, 400))


def _coord(value: Any) -> int | None:
    if value is None or value == "":
        return None
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return None


def _norm_gesture(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "action": str(item.get("action") or "wait").lower(),
        "detail": str(item.get("detail") or ""),
        "x": _coord(item.get("x")),
        "y": _coord(item.get("y")),
        "text": None if item.get("text") is None else str(item.get("text")),
        "keys": None if item.get("keys") is None else str(item.get("keys")),
        "wait_ms": _cap_wait(item.get("wait_ms"), 200),
    }


def _gestures_from_advice(data: dict[str, Any]) -> list[dict[str, Any]]:
    raw = data.get("actions")
    items: list[dict[str, Any]] = []
    if isinstance(raw, list):
        for item in raw:
            if isinstance(item, dict) and item.get("action"):
                items.append(_norm_gesture(item))
            if len(items) >= 3:
                break
    if not items:
        items.append(_norm_gesture(data))
    out: list[dict[str, Any]] = []
    for g in items:
        out.append(g)
        if g["action"] in ("done", "fail", "wait_human"):
            break
    return out[:3]


def _close_json(text: str) -> str:
    """Дописывает незакрытые кавычки и скобки в обрезанном JSON."""
    stack: list[str] = []
    in_str = False
    esc = False
    for ch in text:
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch in "{[":
            stack.append(ch)
        elif ch == "}" and stack and stack[-1] == "{":
            stack.pop()
        elif ch == "]" and stack and stack[-1] == "[":
            stack.pop()
    if in_str:
        text += '"'
    text += "".join("}" if ch == "{" else "]" for ch in reversed(stack))
    return text


_ANALYSIS_MARKERS = (
    "почему",
    "диагност",
    "разбер",
    "проанализ",
    "что не так",
    "причин",
    "не делают",
    "не заказ",
)

_THIN_DONE = (
    "сайт открыт",
    "страница открыта",
    "браузер открыт",
    "цель достигнута",
)


def goal_needs_conclusion(goal: str) -> bool:
    text = (goal or "").lower()
    return any(marker in text for marker in _ANALYSIS_MARKERS)


def recent_history(steps: list[Any] | None, limit: int = 20) -> list[str]:
    """Недавние шаги для модели: не один последний жест, а ход задачи."""
    rows: list[str] = []
    for step in steps or []:
        kind = str(getattr(step, "kind", "") or "")
        if kind == "plan":
            continue
        title = str(getattr(step, "title", "") or "").strip()
        detail = re.sub(r"\s+", " ", str(getattr(step, "detail", "") or "").strip())[:240]
        index = getattr(step, "step_index", "")
        rows.append(f"{index}. {kind} | {title} | {detail}")
    return rows[-limit:]


def loop_hint(steps: list[Any] | None) -> str:
    """Если агент снова открывает тот же адрес, сказать модели сменить жест."""
    actions = [step for step in (steps or []) if str(getattr(step, "kind", "") or "") == "action"][-8:]
    if len(actions) < 3:
        return ""
    urls: list[str] = []
    for step in actions:
        blob = f"{getattr(step, 'title', '')} {getattr(step, 'detail', '')}".lower()
        for raw in re.findall(r"https?://[^\s\"'<>]+", blob):
            urls.append(raw.rstrip(".,;)").split("?")[0].rstrip("/"))
    if urls:
        counts: dict[str, int] = {}
        for url in urls:
            counts[url] = counts.get(url, 0) + 1
        url, seen = max(counts.items(), key=lambda item: item[1])
        if seen >= 3:
            return (
                f"Зацикливание: {url} уже открывали {seen} раз. "
                "Не открывай этот адрес снова. Иди по странице: меню, каталог, карточка, корзина, форма заказа. "
                "Если путь уже осмотрен, напиши вывод по цели и поставь mark_done."
            )
    titles = [str(getattr(step, "title", "") or "") for step in actions[-4:]]
    if len(titles) == 4 and len(set(titles)) == 1:
        return "Последние жесты одинаковые. Смени действие. Если цель уже видна — напиши вывод и mark_done."
    return ""


def _conclusion_text(data: dict[str, Any], first: dict[str, Any]) -> str:
    return " ".join(
        part
        for part in (
            str(data.get("observe") or "").strip(),
            str(first.get("detail") or "").strip(),
            str(data.get("detail") or "").strip(),
        )
        if part
    )


def _done_is_real(data: dict[str, Any], first: dict[str, Any], goal: str = "") -> bool:
    """«Готово» при пустом документе и фразе «нужно ввести» — это ещё не результат."""
    claimed = bool(data.get("mark_done")) or str(first.get("action") or "") == "done"
    if not claimed:
        return False
    blob = f"{data.get('observe') or ''} {first.get('detail') or ''}".lower()
    if data.get("_truncated"):
        return False
    gestures = _gestures_from_advice(data)
    if any(g["action"] not in ("done", "wait", "wait_human", "fail") for g in gestures):
        return False
    unfinished = (
        "нужно ввест",
        "нужно заполн",
        "нужно напис",
        "пустой",
        "пуст ",
        "пустая",
        "ещё не",
        "еще не",
        "не введ",
        "не заполн",
        "не написа",
        "затем ввест",
        "потом ввест",
        "должна была",
        "должен был",
        "должно было",
        "должны были",
    )
    if any(w in blob for w in unfinished):
        return False
    if goal_needs_conclusion(goal):
        conclusion = _conclusion_text(data, first)
        low = conclusion.lower()
        if len(conclusion) < 120:
            return False
        if any(phrase in low for phrase in _THIN_DONE) and len(conclusion) < 180:
            return False
    return True


def _parse_advice(raw: str) -> dict[str, Any]:
    text = re.sub(r"```(?:json)?", "", (raw or "").strip()).strip("` \n")
    start = text.find("{")
    if start < 0:
        return {}
    chunk = text[start:]
    try:
        data, _ = json.JSONDecoder().raw_decode(chunk)
        if isinstance(data, dict):
            return data
    except json.JSONDecodeError:
        pass
    # Обрезанный JSON (лимит токенов) — закрываем кавычки и скобки.
    for end in range(len(chunk), max(0, len(chunk) - 4000), -1):
        if chunk[end - 1] not in '0123456789"tfnul}]':
            continue
        trial = _close_json(chunk[:end].rstrip().rstrip(",:"))
        try:
            data = json.loads(trial)
        except json.JSONDecodeError:
            continue
        if isinstance(data, dict) and (data.get("action") or data.get("actions")):
            data["_truncated"] = True
            return data
    return {}


async def plan_task(db: AsyncSession, task: DesktopTask, agent: Agent | None) -> DesktopTask:
    """Сразу в очередь. Отдельный долгий план на grok-4.7 только откладывает первый клик."""
    del agent
    goal = (task.instruction or task.title or "Выполнить задачу на ПК").strip()
    plan = [{"id": 1, "action": "goal", "detail": goal[:500], "needs_human": False}]
    task.plan = plan
    task.current_step = 0
    task.status = DesktopTaskStatus.queued.value
    await add_step(
        db,
        task,
        kind="plan",
        title="Беру цель в работу",
        detail=goal[:500],
        payload={"plan": plan},
    )
    task.updated_at = utcnow()
    await db.commit()
    await db.refresh(task)
    return task


async def advise_next_action(
    db: AsyncSession,
    task: DesktopTask,
    *,
    screenshot_note: str = "",
    screen_width: int = 0,
    screen_height: int = 0,
    screenshot_jpeg_b64: str = "",
) -> dict[str, Any]:
    """Один шаг computer-use: смотрит скриншот и решает жест. Без шаблонов UI."""
    org = await db.get(Organization, task.org_id)
    agent = await db.get(Agent, task.agent_id) if task.agent_id else None
    llm = LLMProvider(dict((org.settings or {}).get("llm") or {}) if org else {})
    plan = list(task.plan or [])
    dept = task.department or "general"
    ctx = DEPT_CONTEXT.get(dept, DEPT_CONTEXT["general"])

    goal = f"{task.title}\n{task.instruction}".strip()
    recent = recent_history(task.steps)
    stuck = loop_hint(task.steps)
    # Снимок и цель уже прочитаны. Закрываем транзакцию до запроса к модели,
    # иначе SQLite держит запись всё время ответа (десятки секунд) и стол получает database is locked.
    await db.commit()
    phones = _extract_phones(f"{task.title}\n{task.instruction}")
    phone_for_plus7 = next((p for p in phones if len(p) == 10 and p.startswith("9")), None)
    if not phone_for_plus7 and phones:
        p0 = phones[0]
        phone_for_plus7 = p0[1:] if len(p0) == 11 and p0[0] in "87" else p0

    system = (
        f"Ты управляешь мышью и клавиатурой Windows ({dept}). {ctx}\n"
        "Решай сам по скриншоту и цели. Верни ТОЛЬКО JSON без markdown.\n"
        '{"observe":"что видно на скрине",'
        '"actions":[{"action":"click|type|hotkey|scroll|wait|open|focus|wait_human|done|fail",'
        '"detail":"зачем","x":null,"y":null,"text":null,"keys":null,"wait_ms":200}],'
        '"needs_human":false,"human_prompt":"","mark_done":false,'
        '"failed":false,"error":""}\n'
        f"x,y — пиксели этого скриншота {screen_width}x{screen_height}. В пачке один жест.\n"
        "Если прошлый жест не изменил экран, не повторяй его. "
        "Следующий жест — клик по контролу, который должен принять ввод.\n"
        "Сайт открывай action=open и text=полный https URL только если его ещё нет на экране. "
        "Уже открытый сайт не открывай снова: кликай меню, каталог, карточку, корзину и форму.\n"
        "Программу открывай action=open и text=имя программы, как его запускает Windows.\n"
        "Окно с localhost:3011, «Ход выполнения» или WorldCashbox Desk — журнал этой задачи. "
        "Клики и ввод внутри него отбрасываются. "
        "Панель задач, Пуск, рабочий стол и другие программы кликать можно.\n"
        "Длинный текст клади целиком в один жест type.\n"
        "История шагов уже передана. Не начинай задачу заново.\n"
        "Если цель — разбор или диагностика, пройди нужный путь на экране и напиши ответ сотруднику. "
        "mark_done=true для такой цели только вместе с этим ответом в detail, не с фразой «сайт открыт».\n"
        "mark_done=true только если результат уже виден на этом скриншоте или ответ уже можно дать. "
        "Жест из этого ответа ещё не выполнен, вместе с ним done не ставь."
    )
    history = "\n".join(recent) if recent else "нет"
    text_user = (
        f"ЦЕЛЬ:\n{task.title}\n{task.instruction}\n\n"
        f"Размер скриншота: {screen_width}x{screen_height}\n"
        f"Прошлый жест: {screenshot_note or 'нет'}\n"
        f"История шагов:\n{history}\n"
        f"{stuck}\n"
        "Следующий жест к этой цели."
    )

    # Текст до картинки — выше точность кликов у vision-моделей
    user_content: Any
    if screenshot_jpeg_b64:
        user_content = [
            {"type": "input_text", "text": text_user},
            {
                "type": "input_image",
                "image_url": f"data:image/jpeg;base64,{screenshot_jpeg_b64}",
                "detail": "auto",
            },
        ]
    else:
        user_content = text_user

    settings = get_settings()
    use_claude = (
        settings.computer_backend.strip().lower() == "claude"
        and bool(settings.anthropic_api_key)
        and bool(screenshot_jpeg_b64)
    )
    billing_block = False
    if use_claude:
        try:
            data = await claude_next_action(
                goal=f"{task.title}\n{task.instruction}",
                screenshot_jpeg_b64=screenshot_jpeg_b64,
                screen_width=screen_width,
                screen_height=screen_height,
                recent=recent,
            )
            result = {"model": data.get("model") or settings.computer_model, "content": ""}
        except Exception as exc:
            msg = str(exc)
            billing_block = any(k in msg.lower() for k in ("402", "credit", "balance", "billing", "payment"))
            data = {
                "action": "fail" if billing_block else "wait",
                "detail": f"Claude computer use: {exc}",
                "observe": f"Claude computer use: {exc}",
                "failed": billing_block,
                "error": (
                    "Нужны кредиты Anthropic (console.anthropic.com → Billing)."
                    if billing_block
                    else ""
                ),
            }
            result = {"model": settings.computer_model or "claude", "content": ""}
    else:
        try:
            result = await llm.chat(
                [{"role": "system", "content": system}, {"role": "user", "content": user_content}],
                model=VISION_MODEL,
                tools=None,
                max_tokens=2000,
                temperature=0.1,
                reasoning_effort="none",
                request_timeout=45.0,
            )
            data = _parse_advice(result.get("content") or "")
        except Exception as exc:
            msg = str(exc)
            billing_block = any(
                k in msg.lower() for k in ("402", "payment required", "credit", "billing", "insufficient")
            )
            data = {
                "action": "fail" if billing_block else "wait",
                "detail": f"vision error: {exc}",
                "observe": f"vision error: {exc}",
                "failed": billing_block,
                "error": (
                    "У xAI закончились кредиты (402 Payment Required). Пополните баланс на console.x.ai."
                    if billing_block
                    else f"Ошибка vision API: {exc}"
                ),
            }
            result = {"model": VISION_MODEL, "content": ""}
    if not data:
        data = {
            "action": "wait",
            "detail": "Не удалось разобрать ответ модели — пауза",
            "wait_ms": 200,
        }

    truncated = bool(data.get("_truncated"))
    gestures = _gestures_from_advice(data)
    first = gestures[0]
    action = first["action"]
    needs_human = bool(data.get("needs_human")) or action == "wait_human" or _needs_human(
        str(first.get("detail") or "") + " " + str(data.get("human_prompt") or "")
    )
    if action not in ("wait_human",) and not bool(data.get("needs_human")):
        needs_human = False
    human_prompt = str(
        data.get("human_prompt") or (first.get("detail") if needs_human else "") or ""
    )

    out = {
        "action": action,
        "detail": str(first.get("detail") or data.get("observe") or ""),
        "x": first.get("x"),
        "y": first.get("y"),
        "text": first.get("text"),
        "keys": first.get("keys"),
        "wait_ms": _cap_wait(first.get("wait_ms"), 200),
        "needs_human": needs_human or action == "wait_human",
        "human_prompt": human_prompt if (needs_human or action == "wait_human") else "",
        "mark_done": False if truncated else _done_is_real(data, first, goal),
        "failed": bool(data.get("failed")) or action == "fail",
        "error": str(data.get("error") or ""),
        "observe": str(data.get("observe") or ""),
        "truncated": truncated,
        "actions": gestures,
    }
    if truncated and out["detail"]:
        out["detail"] = f"{out['detail']} · текст обрезан лимитом, продолжи с места обрыва"
    if out["mark_done"] and goal_needs_conclusion(goal):
        conclusion = str(data.get("observe") or "").strip()
        if len(conclusion) > len(str(out["detail"] or "")):
            out["detail"] = conclusion[:2000]

    if out["mark_done"]:
        task.current_step = max(len(plan) - 1, 0)
    elif isinstance(data.get("milestone"), int) and plan:
        task.current_step = max(0, min(int(data["milestone"]), len(plan) - 1))

    await add_step(
        db,
        task,
        kind="observe",
        title=f"Решение: {out['action']}",
        detail=f"{(out.get('observe') or out['detail'] or screenshot_note)[:420]} · {result.get('model') or VISION_MODEL}",
        payload={"advise": out, "has_screenshot": bool(screenshot_jpeg_b64)},
    )
    await db.commit()
    return out


async def continue_after_human(db: AsyncSession, task: DesktopTask, response: str) -> DesktopTask:
    task.human_response = response
    await add_step(
        db,
        task,
        kind="human",
        title="Человек выполнил шаг",
        detail=response or "Готово",
    )
    task.human_prompt = ""
    task.current_step = int(task.current_step or 0) + 1
    plan = list(task.plan or [])
    if task.current_step >= len(plan):
        task.status = DesktopTaskStatus.queued.value
        task.current_step = max(len(plan) - 1, 0)
        await add_step(
            db,
            task,
            kind="note",
            title="Продолжаем после человека",
            detail="Агент продолжит по экрану.",
        )
    else:
        nxt = plan[task.current_step]
        if nxt.get("needs_human") or nxt.get("action") == "wait_human":
            task.status = DesktopTaskStatus.waiting_human.value
            task.human_prompt = str(nxt.get("detail") or "Нужно ваше действие")
            await add_step(db, task, kind="human", title="Нужен человек", detail=task.human_prompt)
        else:
            task.status = DesktopTaskStatus.queued.value
            await add_step(
                db,
                task,
                kind="note",
                title="Продолжаем",
                detail=f"Следующая веха: {nxt.get('detail')}",
            )
    task.updated_at = utcnow()
    await db.commit()
    await db.refresh(task)
    return task
