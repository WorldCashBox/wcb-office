import type { AppShellNavItem } from "./wcb-shell";

const work = ["office", "board", "desk", "clients", "deals", "knowledge", "messages"];
const admin = ["users", "roles", "audit", "infra", "platform", "finance"];

export function officeNavGroups(nav: AppShellNavItem[]) {
  return [
    { id: "work", defaultOpen: true, label: "Моя работа", items: nav.filter((item) => work.includes(item.id)) },
    { id: "tools", label: "Инструменты", items: nav.filter((item) => item.id !== "profile" && !work.includes(item.id) && !admin.includes(item.id)) },
    { id: "admin", label: "Управление", items: nav.filter((item) => admin.includes(item.id)) },
  ];
}
