"""Present Digital form responses without changing the original submission."""

import json
import re


def display_payload(source: str, payload: dict) -> dict:
    if source != "site-digital" or not payload.get("comment"):
        return payload
    result = payload.copy()
    lines = []
    for line in payload["comment"].splitlines():
        contact = re.fullmatch(r"Контакт (\w+): (.+)", line)
        if contact:
            channel, value = contact.groups()
            if channel in ("phone", "email") and value in (payload.get("phone"), payload.get("email")):
                continue
            label = {"phone": "Телефон", "email": "Почта", "telegram": "Telegram", "max": "MAX"}.get(channel, channel)
            lines.append(f"{label} — {value}")
            continue
        if not line.startswith(("{", "[")):
            lines.append(line)
            continue
        try:
            data = json.loads(line)
        except (ValueError, RecursionError):
            if line.startswith(('{"siteType"', '[{"role"')):
                lines.append("Часть ответа конструктора не удалось прочитать.")
            else:
                lines.append(line)
            continue
        if isinstance(data, dict) and data.get("siteType") == "landing_services":
            if not result.get("city") and isinstance(data.get("city"), str):
                result["city"] = data["city"]
            lines.append("Лендинг для услуг")
            for key, label in (("companyName", "Компания"), ("niche", "Сфера деятельности"),
                               ("offerings", "Предложение"), ("prompt", "Пожелания к сайту")):
                value = data.get(key)
                if isinstance(value, str) and value and not (key == "companyName" and value == payload["name"]):
                    lines.append(f"{label} — {value}")
            if isinstance(data.get("hasWebsite"), bool):
                lines.append("Уже есть сайт" if data["hasWebsite"] else "Сайта пока нет")
        elif isinstance(data, list) and data and all(
            isinstance(t, dict) and t.get("role") in ("user", "assistant") and isinstance(t.get("content"), str)
            for t in data
        ):
            for turn in data:
                author = "Клиент" if turn["role"] == "user" else "Помощник"
                lines.append(f"{author} — {turn['content']}")
        else:
            lines.append(line)
    result["comment"] = "\n".join(lines).strip()
    return result
