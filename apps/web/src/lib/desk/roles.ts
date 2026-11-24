export type AppRole = "owner" | "admin" | "sales" | "accountant" | "operator";

export function normalizeRole(role: string | undefined): AppRole {
  if (role === "operator") return "sales";
  if (role === "owner" || role === "admin" || role === "sales" || role === "accountant") {
    return role;
  }
  return "sales";
}

export function isAdminRole(role: string | undefined) {
  const r = normalizeRole(role);
  return r === "owner" || r === "admin";
}

export function homePathForRole(role: string | undefined) {
  const r = normalizeRole(role);
  if (r === "accountant") return "/desk/crm/renewals";
  return "/desk/crm/pipeline";
}

type NavItem = { href: string; label: string };

/** Меню под роль: менеджеру — очередь и воронка; бухгалтеру — кабинет; админу — всё. */
export function navForRole(role: string | undefined): NavItem[] {
  const r = normalizeRole(role);
  if (r === "accountant") {
    return [
      { href: "/desk/crm/renewals", label: "Продления" },
      { href: "/desk/crm/tasks", label: "Задачи" },
      { href: "/desk/tasks", label: "Задачи на ПК" },
      { href: "/desk/workspace", label: "Кабинет" },
      { href: "/desk/knowledge", label: "База знаний" },
    ];
  }
  if (r === "sales") {
    return [
      { href: "/desk/crm/pipeline", label: "Воронка" },
      { href: "/desk/crm/inbox", label: "Мессенджеры" },
      { href: "/desk/crm/calls", label: "Телефония" },
      { href: "/desk/crm/clients", label: "Клиенты" },
      { href: "/desk/crm/tasks", label: "Задачи" },
      { href: "/desk/crm/renewals", label: "Продления" },
      { href: "/desk/tasks", label: "Задачи на ПК" },
      { href: "/desk/workspace", label: "Кабинет" },
    ];
  }
  return [
    { href: "/desk/crm/pipeline", label: "Воронка" },
    { href: "/desk/crm/inbox", label: "Мессенджеры" },
    { href: "/desk/crm/clients", label: "Клиенты" },
    { href: "/desk/crm/catalog", label: "Каталог" },
    { href: "/desk/crm/tasks", label: "Задачи" },
    { href: "/desk/crm/dashboard", label: "Аналитика" },
    { href: "/desk/workspace", label: "Кабинет" },
    { href: "/desk/staff", label: "Сотрудники" },
    { href: "/desk/tasks", label: "Задачи на ПК" },
    { href: "/desk/channels", label: "Каналы" },
    { href: "/desk/knowledge", label: "База знаний" },
    { href: "/desk/settings", label: "Настройки" },
  ];
}

export const ROLE_LABEL: Record<AppRole, string> = {
  owner: "Владелец",
  admin: "Администратор",
  sales: "Менеджер продаж",
  accountant: "Бухгалтер",
  operator: "Менеджер продаж",
};

export const DEPT_LABEL: Record<string, string> = {
  sales: "Продажи",
  accounting: "Бухгалтерия",
  digital: "Digital",
  general: "Общее",
};
