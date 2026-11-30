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
export type NavGroup = { title: string; items: NavItem[] };

const EXTRA_GROUPS: NavGroup[] = [
  {
    title: "В CRM",
    items: [
      { href: "/desk/crm/calls", label: "Телефония" },
      { href: "/desk/crm/renewals", label: "Продления" },
      { href: "/desk/crm/team", label: "Команда" },
      { href: "/desk/crm/automation", label: "Автоматизации" },
      { href: "/desk/crm/integrations", label: "Интеграции" },
      { href: "/desk/crm/settings", label: "Настройки ИИ" },
    ],
  },
  {
    title: "Сервис",
    items: [
      { href: "/desk/inbox", label: "Входящие" },
      { href: "/desk/pipelines", label: "Воронки" },
      { href: "/desk/followups", label: "Дожим" },
      { href: "/desk/onboarding", label: "Онбординг" },
      { href: "/desk/widget-demo", label: "Виджет" },
    ],
  },
];

/** Роль Office → меню стола. Админ видит разделы владельца, менеджер — короткий список. */
export function menuRole(role: string | undefined): string | undefined {
  if (role === "owner" || role === "admin" || role === "integrator") return "admin";
  if (role === "manager") return "sales";
  return role;
}

/** Меню под роль: менеджеру — очередь и воронка, бухгалтеру — продления, админу — всё, включая кабинет. */
const WCB_BASE_HREFS = new Set(["/desk/crm/clients", "/desk/crm/catalog"]);

export function navForRole(role: string | undefined, orgSlug?: string): NavItem[] {
  const r = normalizeRole(menuRole(role));
  if (r === "accountant") {
    return [
      { href: "/desk/crm/renewals", label: "Продления" },
      { href: "/desk/crm/tasks", label: "Задачи" },
      { href: "/desk/tasks", label: "Задачи на ПК" },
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
    ].filter((item) => orgSlug === "wcb" || !WCB_BASE_HREFS.has(item.href));
  }
  return [
    { href: "/desk/crm/pipeline", label: "Воронка" },
    { href: "/desk/crm/inbox", label: "Мессенджеры" },
    { href: "/desk/crm/clients", label: "Клиенты" },
    { href: "/desk/crm/catalog", label: "Каталог" },
    { href: "/desk/crm/tasks", label: "Задачи" },
    { href: "/desk/crm/dashboard", label: "Аналитика" },
    { href: "/desk/workspace", label: "Кабинет" },
    { href: "/desk/staff", label: "Агенты" },
    { href: "/desk/tasks", label: "Задачи на ПК" },
    { href: "/desk/channels", label: "Каналы" },
    { href: "/desk/knowledge", label: "База знаний" },
    { href: "/desk/settings", label: "Настройки" },
  ].filter((item) => orgSlug === "wcb" || !WCB_BASE_HREFS.has(item.href));
}

/** Основные разделы роли и, у владельца, служебные экраны отдельными группами. */
export function navGroupsForRole(role: string | undefined, orgSlug?: string): NavGroup[] {
  const groups: NavGroup[] = [{ title: "", items: navForRole(role, orgSlug) }];
  if (normalizeRole(menuRole(role)) === "admin") groups.push(...EXTRA_GROUPS);
  return groups;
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
