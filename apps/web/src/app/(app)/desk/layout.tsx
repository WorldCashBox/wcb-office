"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import "./desk.css";

const LINKS = [
  { href: "/desk/crm/pipeline", label: "Воронка" },
  { href: "/desk/crm/inbox", label: "Мессенджеры" },
  { href: "/desk/crm/calls", label: "Телефония" },
  { href: "/desk/crm/clients", label: "Клиенты" },
  { href: "/desk/crm/catalog", label: "Каталог" },
  { href: "/desk/crm/tasks", label: "Задачи" },
  { href: "/desk/crm/renewals", label: "Продления" },
  { href: "/desk/crm/team", label: "Команда" },
  { href: "/desk/crm/automation", label: "Автоматизации" },
  { href: "/desk/crm/dashboard", label: "Аналитика" },
  { href: "/desk/crm/integrations", label: "Интеграции" },
  { href: "/desk/crm/settings", label: "Настройки" },
  { href: "/desk/workspace", label: "Кабинет" },
  { href: "/desk/staff", label: "Сотрудники" },
  { href: "/desk/tasks", label: "Задачи на ПК" },
  { href: "/desk/inbox", label: "Входящие" },
  { href: "/desk/pipelines", label: "Воронки" },
  { href: "/desk/channels", label: "Каналы" },
  { href: "/desk/knowledge", label: "База знаний" },
  { href: "/desk/followups", label: "Дожим" },
  { href: "/desk/settings", label: "Организация" },
  { href: "/desk/onboarding", label: "Онбординг" },
  { href: "/desk/widget-demo", label: "Виджет" },
];

export default function DeskLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return (
    <div className="desk-app">
      <aside className="desk-nav">
        <div className="desk-nav-brand">Стол</div>
        <nav>
          {LINKS.map((item) => {
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link key={item.href} href={item.href} className={active ? "on" : ""}>
                {item.label}
              </Link>
            );
          })}
        </nav>
      </aside>
      <div className="desk-main">{children}</div>
    </div>
  );
}
