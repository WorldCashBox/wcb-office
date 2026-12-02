"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { tasksFetch } from "@/lib/tasks/api";
import { useBoard } from "./BoardProvider";
import styles from "./EngineeringPanel.module.css";

type Job = {
  id: string;
  cardId: string;
  title: string;
  kind: string;
  kindLabel: string;
  clientInOffice: boolean;
  status: string;
  assigneeId?: string | null;
  assigneeName: string;
  startsAt: string | null;
  endsAt: string | null;
  waitingComment: string;
  checklist: string[];
  kpi: number;
  recommendations: string;
};

type State = {
  canManage: boolean;
  mySkills: string[];
  fns: { ok: boolean; detail: string };
  jobs: Job[];
  prompts: Job[];
  stats: { name: string; active: number; waiting: number; done: number; kpi: number }[];
  checklists: { id: string; title: string; kind: string; clientInOffice: boolean | null; items: string[] }[];
};

const KINDS = [
  ["diagnostics", "Диагностика"],
  ["repair", "Ремонт"],
  ["registration", "Регистрация"],
  ["reregistration", "Перерегистрация"],
] as const;

const STATUS: Record<string, string> = { pool: "Пул", active: "В работе", waiting: "Ожидание", done: "Готово" };

function when(value: string | null) {
  if (!value) return "время назначит система";
  return new Date(value).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function fail(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}

function todayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function durationMinutes(kind: string, clientInOffice: boolean) {
  return kind === "diagnostics" && clientInOffice ? 15 : 60;
}

function slotIso(dateIso: string, hhmm: string) {
  return new Date(`${dateIso}T${hhmm}:00`).toISOString();
}

function buildSlots(dateIso: string) {
  const slots: { label: string; iso: string }[] = [];
  for (let hour = 8; hour <= 19; hour += 1) {
    for (const minute of [0, 30] as const) {
      if (hour === 19 && minute === 30) continue;
      const label = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
      slots.push({ label, iso: slotIso(dateIso, label) });
    }
  }
  return slots;
}

function ceilHalfHourMs(ms: number) {
  const step = 30 * 60 * 1000;
  return Math.ceil(ms / step) * step;
}

function SlotGrid({
  day,
  onDay,
  duration,
  durationHint,
  slots,
  selected,
  onSelect,
  busyStarts,
}: {
  day: string;
  onDay: (value: string) => void;
  duration: number;
  durationHint: string;
  slots: { label: string; iso: string }[];
  selected: string;
  onSelect: (iso: string) => void;
  busyStarts: Set<number>;
}) {
  return (
    <div className={styles.slotBox}>
      <div className={styles.grid}>
        <label className={styles.field}>
          <span>День</span>
          <input type="date" value={day} onChange={(e) => onDay(e.target.value || todayIso())} />
        </label>
        <div className={styles.field}>
          <span>Длительность</span>
          <strong className={styles.duration}>{duration} мин{durationHint}</strong>
        </div>
      </div>
      <p className={styles.hint}>Слоты по 30 минут. Занятые у инженера отмечены. При конфликте система сдвинет на +30 мин.</p>
      <div className={styles.slots} role="group" aria-label="Слоты времени">
        {slots.map((slot) => {
          const busy = busyStarts.has(ceilHalfHourMs(new Date(slot.iso).getTime()));
          const on = selected === slot.iso;
          return (
            <button
              key={slot.label}
              type="button"
              className={`${styles.slot}${on ? ` ${styles.slotOn}` : ""}${busy ? ` ${styles.slotBusy}` : ""}`}
              aria-pressed={on}
              onClick={() => onSelect(slot.iso)}
            >
              {slot.label}
            </button>
          );
        })}
      </div>
      {selected ? <p className={styles.hint}>Выбрано: {new Date(selected).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</p> : null}
    </div>
  );
}

export function EngineeringPanel() {
  const { board, selectedCardId } = useBoard();
  const [data, setData] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [kind, setKind] = useState<string>("repair");
  const [inOffice, setInOffice] = useState(false);
  const [amount, setAmount] = useState("");
  const [comment, setComment] = useState("");
  const [doneComment, setDoneComment] = useState("");
  const [recommendations, setRecommendations] = useState("");
  const [skillUser, setSkillUser] = useState("");
  const [skillSet, setSkillSet] = useState<string[]>(["repair"]);
  const [listTitle, setListTitle] = useState("");
  const [listItems, setListItems] = useState("");
  const [prompt, setPrompt] = useState<Job | null>(null);
  const [slotDay, setSlotDay] = useState(todayIso);
  const [slotIsoValue, setSlotIsoValue] = useState("");

  async function load() {
    const next = await api<State>("/api/v1/engineering/state");
    setData(next);
    setPrompt((current) => current ?? next.prompts[0] ?? null);
  }

  useEffect(() => {
    load().catch((e) => setError(fail(e)));
    api<{ ok: boolean; detail: string }>("/api/v1/engineering/fns/refresh", { method: "POST" })
      .then(() => load())
      .catch(() => undefined);
  }, []);

  const card = board.columns.flatMap((column) => column.cards).find((item) => item.id === selectedCardId) ?? null;
  const job = data?.jobs.find((item) => item.cardId === card?.id) ?? null;
  const pool = data?.jobs.filter((item) => item.status === "pool") ?? [];
  const fnsOk = Boolean(data?.fns.ok);
  const workKind = job?.kind || kind;
  const workInOffice = job ? job.clientInOffice : inOffice;
  const duration = durationMinutes(workKind, workInOffice);
  const slots = useMemo(() => buildSlots(slotDay), [slotDay]);
  const busyStarts = useMemo(() => {
    const owner = job?.assigneeId;
    if (!owner || !data) return new Set<number>();
    const taken = new Set<number>();
    for (const item of data.jobs) {
      if (item.id === job?.id) continue;
      if (item.assigneeId !== owner || !item.startsAt) continue;
      if (item.status !== "active" && item.status !== "waiting") continue;
      taken.add(ceilHalfHourMs(new Date(item.startsAt).getTime()));
    }
    return taken;
  }, [data, job]);

  async function run(path: string, body?: unknown) {
    setError("");
    const result = await api<{ cardId?: string; startsAt?: string | null; endsAt?: string | null }>(path, {
      method: "POST",
      body: body ? JSON.stringify(body) : undefined,
    });
    if (result?.cardId && result.startsAt && result.endsAt) {
      await tasksFetch(`cards/${result.cardId}`, {
        method: "PATCH",
        body: JSON.stringify({ startsAt: result.startsAt, endsAt: result.endsAt }),
      });
    }
    await load();
  }

  async function createJob(e: FormEvent) {
    e.preventDefault();
    if (!card) return;
    await run("/api/v1/engineering/jobs", {
      card_id: card.id,
      title: card.title,
      kind,
      client_in_office: inOffice,
      amount: Number(amount) || 0,
      starts_at: slotIsoValue || null,
    });
    setSlotIsoValue("");
  }

  async function addChecklist(e: FormEvent) {
    e.preventDefault();
    setError("");
    await api("/api/v1/engineering/checklists", {
      method: "POST",
      body: JSON.stringify({
        title: listTitle,
        kind,
        client_in_office: inOffice,
        items: listItems.split("\n"),
      }),
    });
    setListTitle("");
    setListItems("");
    await load();
  }

  function act(path: string, body?: unknown) {
    void run(path, body).catch((err) => setError(fail(err)));
  }

  function schedule(selected?: string | null) {
    if (!job) return;
    act(`/api/v1/engineering/jobs/${job.id}/schedule`, { starts_at: selected || null });
    setSlotIsoValue("");
  }

  const slotGrid = (
    <SlotGrid
      day={slotDay}
      onDay={(value) => { setSlotDay(value); setSlotIsoValue(""); }}
      duration={duration}
      durationHint={workKind === "diagnostics" && workInOffice ? " · клиент в офисе" : ""}
      slots={slots}
      selected={slotIsoValue}
      onSelect={setSlotIsoValue}
      busyStarts={busyStarts}
    />
  );

  return (
    <section className={styles.desk} data-engineering="">
      <header className={styles.head}>
        <div>
          <h2>Инженерный отдел</h2>
          <p>Общий пул, время инженера и чек-лист для клиента.</p>
        </div>
      </header>
      <div className={fnsOk ? `${styles.fns} ${styles.fnsOk}` : `${styles.fns} ${styles.fnsBad}`} title={data?.fns.detail || "Проверяем сайт ФНС"}>
        <i className={styles.lamp} />
        <span>ФНС</span>
        <strong>{data ? (fnsOk ? "Работает" : "Не отвечает") : "…"}</strong>
      </div>
      {data?.fns.detail ? <p className={styles.fnsDetail}>{data.fns.detail}</p> : null}

      {error && <p className="error">{error}</p>}

      <div className={styles.stats}>
        {(data?.stats.length ? data.stats : [{ name: "Отдел", active: 0, waiting: 0, done: 0, kpi: 0 }]).map((row) => (
          <div className={styles.stat} key={row.name}>
            <b>{row.name}</b>
            <span>{row.active} в работе · {row.waiting} ждут · {row.done} готово</span>
            <span>KPI {row.kpi} ₽</span>
          </div>
        ))}
      </div>

      <section className={styles.card}>
        <h3>Пул без ответственного</h3>
        {pool.length === 0 ? <p className={styles.empty}>Свободных задач нет. Новая появится здесь после отправки карточки в пул.</p> : (
          <ul className={styles.list}>
            {pool.map((item) => (
              <li className={styles.row} key={item.id}>
                <div>
                  <b>{item.title || item.kindLabel}</b>
                  <small>{item.kindLabel}{item.clientInOffice ? " · клиент в офисе" : ""}</small>
                </div>
                <span />
                <button className="btn btn-primary" type="button" onClick={() => act(`/api/v1/engineering/jobs/${item.id}/take`)}>Взять</button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {!card && (
        <p className={styles.hint}>Чтобы увидеть галочку «Клиент в офисе», выберите задачу в списке ниже и отправьте её в пул.</p>
      )}

      {card && !job && (
        <form className={styles.card} onSubmit={(e) => void createJob(e).catch((err) => setError(fail(err)))}>
          <h3>В пул: {card.title}</h3>
          <div className={styles.grid}>
            <label className={styles.field}>
              <span>Вид работ</span>
              <select value={kind} onChange={(e) => setKind(e.target.value)}>
                {KINDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>
            <label className={styles.field}>
              <span>Сумма реализации, ₽</span>
              <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0" />
            </label>
          </div>
          <label className={styles.check}>
            <input type="checkbox" checked={inOffice} onChange={(e) => setInOffice(e.target.checked)} />
            <span>Клиент в офисе. Диагностика займёт 15 минут</span>
          </label>
          <h4 className={styles.sub}>Время (необязательно)</h4>
          {slotGrid}
          <div className={styles.actions}>
            <button className="btn btn-primary" type="submit">Отправить в пул</button>
          </div>
        </form>
      )}

      {job && (
        <section className={styles.card}>
          <h3>{job.title || card?.title || job.kindLabel}</h3>
          <p className={styles.hint}>{job.kindLabel} · {STATUS[job.status] || job.status} · {job.assigneeName || "без ответственного"} · {when(job.startsAt)}{job.endsAt ? ` — ${when(job.endsAt)}` : ""}{job.clientInOffice ? " · клиент в офисе" : ""}</p>
          {job.checklist.length > 0 && <p className={styles.hint}>Клиенту уйдёт: {job.checklist.join(" · ")}</p>}
          {job.status === "done" ? (
            <p className={styles.hint}>Рекомендации: {job.recommendations}. Начислено {job.kpi} ₽</p>
          ) : (
            <>
              <div className={styles.actions}>
                {job.status === "pool" && <button className="btn btn-primary" type="button" onClick={() => act(`/api/v1/engineering/jobs/${job.id}/take`)}>Взять в работу</button>}
                {job.status === "active" && <button className="btn" type="button" onClick={() => act(`/api/v1/engineering/jobs/${job.id}/blocked`)}>Не могу выполнить</button>}
              </div>
              <h4 className={styles.sub}>Какое время поставить</h4>
              {slotGrid}
              <div className={styles.actions}>
                <button className="btn btn-primary" type="button" disabled={!slotIsoValue} onClick={() => schedule(slotIsoValue)}>Поставить выбранное время</button>
                <button className="btn" type="button" onClick={() => schedule(null)}>Система назначит сама</button>
              </div>
              <label className={styles.field}>
                <span>Почему задача ждёт клиента</span>
                <input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Какие данные запросили" />
              </label>
              <div className={styles.actions}>
                <button className="btn" type="button" onClick={() => act(`/api/v1/engineering/jobs/${job.id}/waiting`, { comment })}>В ожидание</button>
                <button className="btn" type="button" onClick={() => act(`/api/v1/engineering/jobs/${job.id}/more-time`, { reason: comment, minutes: 30 })}>Ещё 30 минут</button>
              </div>
              <div className={styles.grid}>
                <label className={styles.field}>
                  <span>Что сделано</span>
                  <textarea value={doneComment} onChange={(e) => setDoneComment(e.target.value)} />
                </label>
                <label className={styles.field}>
                  <span>Рекомендации клиенту</span>
                  <textarea value={recommendations} onChange={(e) => setRecommendations(e.target.value)} />
                </label>
              </div>
              <div className={styles.actions}>
                <button className="btn btn-primary" type="button" onClick={() => act(`/api/v1/engineering/jobs/${job.id}/done`, { comment: doneComment, recommendations, use_ai: false })}>Закрыть задачу</button>
                <button className="btn" type="button" onClick={() => act(`/api/v1/engineering/jobs/${job.id}/done`, { comment: doneComment, recommendations, use_ai: true })}>Закрыть, рекомендации напишет агент</button>
              </div>
            </>
          )}
        </section>
      )}

      {data?.canManage && (
        <div className={styles.setup}>
          <form className={styles.card} onSubmit={(e) => {
            e.preventDefault();
            void api("/api/v1/engineering/skills", { method: "PUT", body: JSON.stringify({ user_id: skillUser, skills: skillSet }) })
              .then(() => load())
              .catch((err) => setError(fail(err)));
          }}>
            <h3>Навыки</h3>
            <p className={styles.hint}>Инженер берёт из пула только работу, на которую у него есть навык.</p>
            <label className={styles.field}>
              <span>Сотрудник</span>
              <select value={skillUser} onChange={(e) => setSkillUser(e.target.value)} required>
                <option value="">Выберите</option>
                {board.users.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
              </select>
            </label>
            <div className={styles.checks}>
              {KINDS.map(([id, label]) => (
                <label className={styles.check} key={id}>
                  <input type="checkbox" checked={skillSet.includes(id)} onChange={(e) => setSkillSet((current) => e.target.checked ? [...current, id] : current.filter((item) => item !== id))} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <div className={styles.actions}>
              <button className="btn" type="submit">Сохранить навыки</button>
            </div>
          </form>

          <form className={styles.card} onSubmit={(e) => void addChecklist(e).catch((err) => setError(fail(err)))}>
            <h3>Чек-листы</h3>
            <p className={styles.hint}>Список привяжется к выбранному виду работ и сам встанет в новую задачу.</p>
            <label className={styles.field}>
              <span>Название</span>
              <input value={listTitle} onChange={(e) => setListTitle(e.target.value)} required />
            </label>
            <label className={styles.field}>
              <span>Пункты, каждый с новой строки</span>
              <textarea value={listItems} onChange={(e) => setListItems(e.target.value)} />
            </label>
            <div className={styles.actions}>
              <button className="btn" type="submit">Сохранить чек-лист</button>
            </div>
            {data.checklists.length > 0 && (
              <ul className={styles.list}>
                {data.checklists.map((item) => (
                  <li key={item.id}><b>{item.title}</b> <small>{KINDS.find(([id]) => id === item.kind)?.[1] || item.kind} · {item.items.length} п.</small></li>
                ))}
              </ul>
            )}
          </form>
        </div>
      )}

      {prompt && (
        <div className={styles.dialog} role="dialog" aria-modal="true">
          <article>
            <h3>{prompt.title || prompt.kindLabel}</h3>
            <p>Прошло 4 часа. Вернуть задачу в работу?</p>
            {prompt.waitingComment && <p className={styles.hint}>{prompt.waitingComment}</p>}
            <div className={styles.actions}>
              <button className="btn btn-primary" type="button" onClick={() => void run(`/api/v1/engineering/jobs/${prompt.id}/resume`, { yes: true }).then(() => setPrompt(null))}>Да, в работу</button>
              <button className="btn" type="button" onClick={() => void run(`/api/v1/engineering/jobs/${prompt.id}/resume`, { yes: false }).then(() => setPrompt(null))}>Нет, ещё ждём</button>
            </div>
          </article>
        </div>
      )}
    </section>
  );
}
