"use client";

import Link from "next/link";

const SCREENS = [
  { href: "/desk/crm/pipeline", title: "Воронка", text: "Сделки и этапы" },
  { href: "/desk/crm/inbox", title: "Мессенджеры", text: "Переписка с клиентами" },
  { href: "/desk/crm/calls", title: "Телефония", text: "Звонки и пропущенные" },
  { href: "/desk/crm/clients", title: "Клиенты", text: "Карточки из базы" },
  { href: "/desk/crm/catalog", title: "Каталог", text: "Позиции и цены" },
  { href: "/desk/crm/tasks", title: "Задачи", text: "Задачи по сделкам" },
  { href: "/desk/crm/renewals", title: "Продления", text: "ФН, ОФД и СБИС" },
  { href: "/desk/crm/team", title: "Команда", text: "Кто ведёт направление" },
  { href: "/desk/crm/dashboard", title: "Аналитика", text: "Сводка по столу" },
  { href: "/desk/workspace", title: "Кабинет", text: "Диалог с помощником" },
  { href: "/desk/inbox", title: "Входящие", text: "Диалоги агентов" },
  { href: "/desk/tasks", title: "Задачи на ПК", text: "Поручения на компьютер" },
  { href: "/desk/staff", title: "Сотрудники", text: "ИИ-сотрудники" },
  { href: "/desk/pipelines", title: "Воронки", text: "Доски лидов" },
  { href: "/desk/channels", title: "Каналы", text: "Telegram, почта, виджет" },
  { href: "/desk/knowledge", title: "База знаний", text: "Материалы для ответов" },
  { href: "/desk/followups", title: "Дожим", text: "Запланированные касания" },
  { href: "/desk/settings", title: "Настройки", text: "Организация стола" },
  { href: "/desk/onboarding", title: "Онбординг", text: "Чеклист запуска" },
  { href: "/desk/widget-demo", title: "Виджет", text: "Проверка чата на сайте" },
];

export default function DeskHomePage() {
  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div>
        <h1 style={{ margin: "0 0 6px", fontSize: 22 }}>Стол</h1>
        <p style={{ margin: 0, color: "var(--muted)" }}>
          Рабочий стол продаж внутри Office. Вход — текущая сессия.
        </p>
      </div>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
          gap: 12,
        }}
      >
        {SCREENS.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            style={{
              display: "block",
              padding: "14px 16px",
              border: "1px solid var(--line, var(--border))",
              borderRadius: 12,
              background: "var(--panel, var(--bg-card, #fff))",
            }}
          >
            <strong>{item.title}</strong>
            <div style={{ marginTop: 4, color: "var(--muted)", fontSize: 13 }}>{item.text}</div>
          </Link>
        ))}
      </div>
    </div>
  );
}
