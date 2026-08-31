import type { CardData, Priority } from "./types";
import { PRIORITY_DEFAULT, PRIORITY_MAX, PRIORITY_MIN } from "./types";

export { PRIORITY_MIN, PRIORITY_MAX };

export function cn(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[1]![0]!).toUpperCase();
}

export function formatDueDate(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso + "T00:00:00");
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
}

export function dueState(
  iso: string | null,
): "overdue" | "today" | "soon" | "future" | null {
  if (!iso) return null;
  const date = new Date(iso + "T00:00:00");
  if (Number.isNaN(date.getTime())) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((date.getTime() - today.getTime()) / 86_400_000);
  if (diffDays < 0) return "overdue";
  if (diffDays === 0) return "today";
  if (diffDays <= 2) return "soon";
  return "future";
}

const LEGACY: Record<string, Priority> = { low: 2, medium: 3, high: 5 };

export function normalizePriority(raw: unknown): Priority {
  if (typeof raw === "number" && raw >= PRIORITY_MIN && raw <= PRIORITY_MAX) {
    return raw as Priority;
  }
  if (typeof raw === "string") {
    const legacy = LEGACY[raw];
    if (legacy) return legacy;
    const n = Number.parseInt(raw, 10);
    if (n >= PRIORITY_MIN && n <= PRIORITY_MAX) return n as Priority;
  }
  return PRIORITY_DEFAULT;
}

export function sortCardsByPriority<T extends { priority: Priority; order: number }>(
  cards: T[],
): T[] {
  return [...cards].sort((a, b) => b.priority - a.priority || a.order - b.order);
}

export function priorityStripeOpacity(priority: Priority): number {
  return 0.35 + (priority - 1) * 0.15;
}

export function getCardProjectIds(card: Pick<CardData, "projectId" | "projectIds">): string[] {
  if (card.projectIds?.length) return card.projectIds;
  return card.projectId ? [card.projectId] : [];
}

export function cardHasNoProjects(card: Pick<CardData, "projectId" | "projectIds">): boolean {
  return getCardProjectIds(card).length === 0;
}

export function cardMatchesProjectFilter(
  card: Pick<CardData, "projectId" | "projectIds">,
  filterProjectId: string | null,
): boolean {
  if (!filterProjectId) return true;
  if (filterProjectId === "__none__") return cardHasNoProjects(card);
  return getCardProjectIds(card).includes(filterProjectId);
}

export function formatRelativeTime(ts: number): string {
  const diff = Date.now() - ts;
  const sec = Math.round(diff / 1000);
  if (sec < 60) return "только что";
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} мин назад`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr} ч назад`;
  const day = Math.round(hr / 24);
  if (day < 7) return `${day} дн назад`;
  return new Date(ts).toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
}

/** Office email → kanban auth username for «мои задачи». */
const EMAIL_TO_AUTH: Record<string, { id: string; username: string }> = {
  "karina@worldcashbox.ru": { id: "auth-karina", username: "karina" },
  "ivan@worldcashbox.ru": { id: "auth-vanya", username: "ваня" },
  "dmitry@worldcashbox.ru": { id: "auth-logos", username: "logos" },
  "karishavl@bk.ru": { id: "auth-karina", username: "karina" },
  "sobchak347@gmail.com": { id: "auth-vanya", username: "ваня" },
  "laumetsdima@mail.ru": { id: "auth-logos", username: "logos" },
  "admin@worldcashbox.ru": { id: "auth-logos", username: "logos" },
};

const AUTH_TO_BOARD_USER: Record<string, string> = {
  karina: "user-karina",
  logos: "user-dimchik",
  dmitry: "user-dimchik",
  ваня: "user-vanya",
  vanya: "user-vanya",
  ivan: "user-vanya",
};

export function sessionFromOfficeEmail(
  email: string,
  name: string,
  role: string,
): { id: string; username: string; name: string; role: "admin" | "user" } | null {
  const mapped = EMAIL_TO_AUTH[email.trim().toLowerCase()];
  if (!mapped) return null;
  return {
    id: mapped.id,
    username: mapped.username,
    name: name || mapped.username,
    role: role === "admin" ? "admin" : "user",
  };
}

export function boardUserIdForAuthUsername(username: string): string | null {
  return AUTH_TO_BOARD_USER[username.trim().toLowerCase()] ?? null;
}
