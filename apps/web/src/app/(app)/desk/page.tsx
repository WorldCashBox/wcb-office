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
    <div className="desk-home">
      <div>
        <h1 className="page-title">Стол</h1>
        <p className="page-sub">Рабочий стол продаж внутри Office. Вход — текущая сессия.</p>
      </div>
      <div className="desk-home-grid">
        {SCREENS.map((item) => (
          <Link key={item.href} href={item.href} className="desk-home-card">
            <strong>{item.title}</strong>
            <span>{item.text}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
