"use client";

import Link from "next/link";

const STEPS = [
  { n: 1, title: "Вход", text: "Сессия уже открыта в Office. Дальше — сотрудник и база.", href: "/desk" },
  { n: 2, title: "Сотрудник", text: "Настройте первую линию (Александр / Digital) и воронку.", href: "/desk/staff" },
  { n: 3, title: "База знаний", text: "Загрузите FAQ и прайс — без этого нельзя обещать цены.", href: "/desk/knowledge" },
  { n: 4, title: "Канал", text: "Подключите Telegram или виджет сайта.", href: "/desk/channels" },
  { n: 5, title: "Проверка", text: "Создайте тестовый диалог и доведите заявку до менеджера.", href: "/desk/inbox" },
];

export default function OnboardingPage() {
  return (
    <>
      <h1 className="page-title">Онбординг</h1>
      <p className="page-sub">Чеклист: новый клиент на рабочий стол продаж за несколько минут.</p>
      <div style={{ display: "grid", gap: "0.75rem", maxWidth: 720 }}>
        {STEPS.map((s) => (
          <Link key={s.n} href={s.href} className="card" style={{ display: "block" }}>
            <strong>
              {s.n}. {s.title}
            </strong>
            <p style={{ margin: "0.35rem 0 0", color: "var(--muted)" }}>{s.text}</p>
          </Link>
        ))}
      </div>
    </>
  );
}
