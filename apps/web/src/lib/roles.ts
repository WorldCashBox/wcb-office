/** User/org access roles. Integrator = admin rights, not assignable in UI yet. */

export const ASSIGNABLE_ROLES = [
  { id: "admin", label: "Админ" },
  { id: "manager", label: "Менеджер" },
  { id: "viewer", label: "Просмотр" },
] as const;

export type AssignableRoleId = (typeof ASSIGNABLE_ROLES)[number]["id"];

export const ROLE_LABELS: Record<string, string> = {
  owner: "Владелец",
  admin: "Админ",
  integrator: "Интегратор",
  manager: "Менеджер",
  viewer: "Просмотр",
};

export function isAdminRole(role: string | null | undefined): boolean {
  return role === "admin" || role === "integrator";
}

export function roleLabel(role: string | null | undefined): string {
  if (!role) return "—";
  return ROLE_LABELS[role] ?? role;
}
