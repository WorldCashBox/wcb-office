import type {
  CardData,
  CardKind,
  ColumnData,
  MeetingStatus,
  Priority,
  ProjectData,
  ProjectStatus,
  TasksView,
} from "./types";
import { DEFAULT_MEETING_DURATION_MIN, MEETINGS_COLUMN_TITLE, PRIORITY_DEFAULT, PRIORITY_MAX, PRIORITY_MIN } from "./types";

export { PRIORITY_MIN, PRIORITY_MAX, DEFAULT_MEETING_DURATION_MIN, MEETINGS_COLUMN_TITLE };

export function cn(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

/** Пусто / `https://` → null; домен без схемы → `https://…`. */
export function normalizeProjectUrl(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "https://" || trimmed === "http://") return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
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

export function isProjectArchived(status: ProjectStatus): boolean {
  return status === "done";
}

export function sortProjectsByOrder<T extends Pick<ProjectData, "order" | "title">>(
  projects: T[],
): T[] {
  return [...projects].sort((a, b) => a.order - b.order || a.title.localeCompare(b.title, "ru"));
}

/** Активные и на паузе — для бара и назначения на задачи. */
export function visibleProjects(
  projects: ProjectData[],
  opts?: { includeArchived?: boolean },
): ProjectData[] {
  const list = opts?.includeArchived
    ? projects
    : projects.filter((p) => !isProjectArchived(p.status));
  return sortProjectsByOrder(list);
}

/** Для фильтров: сначала живые, архивные в конце с префиксом в label. */
export function projectFilterOptions(
  projects: ProjectData[],
): { value: string; label: string; color: string }[] {
  const live = sortProjectsByOrder(projects.filter((p) => !isProjectArchived(p.status)));
  const archived = sortProjectsByOrder(projects.filter((p) => isProjectArchived(p.status)));
  return [
    ...live.map((p) => ({ value: p.id, label: p.title, color: p.color })),
    ...archived.map((p) => ({
      value: p.id,
      label: `Архив: ${p.title}`,
      color: p.color,
    })),
  ];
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

/** Часы:минуты для итога дня (unix seconds → локальное время). */
export function formatDigestClock(unixSec: number): string {
  return new Date(unixSec * 1000).toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** События, которые имеют смысл в «Итоге» (не каждое поле карточки). */
const DIGEST_ACTIONS = new Set([
  "card_created",
  "card_moved",
  "card_deleted",
  "comment_added",
  "assignee_added",
  "assignee_removed",
  "attachment_added",
  "subtask_added",
  "subtask_done",
]);

export function isDigestWorthyAction(action: string): boolean {
  return DIGEST_ACTIONS.has(action);
}

export function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function startOfLocalDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function addLocalDays(d: Date, days: number): Date {
  const next = startOfLocalDay(d);
  next.setDate(next.getDate() + days);
  return next;
}

/** Понедельник текущей недели (локально). */
export function startOfWeekMonday(d: Date): Date {
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  return addLocalDays(d, diff);
}

export function endOfWeekSunday(d: Date): Date {
  return addLocalDays(startOfWeekMonday(d), 6);
}

export function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

export function addMonths(d: Date, months: number): Date {
  return new Date(d.getFullYear(), d.getMonth() + months, 1);
}

/** 42 ячейки (6×7) от понедельника до воскресенья, включая соседние месяцы. */
export function monthGridDays(month: Date): Date[] {
  const first = startOfMonth(month);
  const gridStart = startOfWeekMonday(first);
  const days: Date[] = [];
  for (let i = 0; i < 42; i++) {
    days.push(addLocalDays(gridStart, i));
  }
  return days;
}

export function dayBoundsUnix(d: Date): { since: number; until: number } {
  const start = startOfLocalDay(d);
  const end = addLocalDays(start, 1);
  return {
    since: Math.floor(start.getTime() / 1000),
    until: Math.floor(end.getTime() / 1000) - 1,
  };
}

export function dueInHorizon(
  dueDate: string | null,
  horizon: "today" | "week",
  ref: Date = new Date(),
): boolean {
  if (!dueDate) return false;
  if (horizon === "today") return dueDate === toIsoDate(ref);
  const start = toIsoDate(startOfWeekMonday(ref));
  const end = toIsoDate(endOfWeekSunday(ref));
  return dueDate >= start && dueDate <= end;
}

export type ColumnKind = "doing" | "review" | "waiting" | "done" | "other";

export function columnKind(title: string): ColumnKind {
  const t = title.split(" · ").at(-1)!.trim().toLowerCase();
  if (t === "готово" || t === "done") return "done";
  if (t === "в процессе" || t === "doing") return "doing";
  if (t === "на проверке" || t === "review") return "review";
  if (t === "в ожидании" || t === "waiting") return "waiting";
  return "other";
}

export function isActiveColumnKind(kind: ColumnKind): boolean {
  return kind === "doing" || kind === "review" || kind === "waiting";
}

export type PlanHorizon = "today" | "week";
export type PlanStage = "doing" | "review" | "due";

/** В план — только незакрытые задачи (не встречи) со сроком в выбранном горизонте. */
export function isInPlan(
  columnTitle: string,
  dueDate: string | null,
  horizon: PlanHorizon,
  ref: Date = new Date(),
  kind: CardKind = "task",
): boolean {
  if (kind === "meeting") return false;
  if (isMeetingsColumnTitle(columnTitle)) return false;
  if (columnKind(columnTitle) === "done") return false;
  return dueInHorizon(dueDate, horizon, ref);
}

/**
 * Стадия внутри колонки человека среди задач на выбранный срок.
 * «На срок» — ещё не взяли в работу / не на проверке.
 */
export function planStage(
  columnTitle: string,
  dueDate: string | null,
  horizon: PlanHorizon,
  ref: Date = new Date(),
  kind: CardKind = "task",
): PlanStage | null {
  if (!isInPlan(columnTitle, dueDate, horizon, ref, kind)) return null;
  const col = columnKind(columnTitle);
  if (col === "doing") return "doing";
  if (col === "review") return "review";
  return "due";
}

export const PLAN_STAGE_ORDER: PlanStage[] = ["doing", "review", "due"];

export const PLAN_STAGE_LABEL: Record<PlanStage, string> = {
  doing: "В процессе",
  review: "На проверке",
  due: "На срок",
};

/**
 * На фоне — сопровождение, не попавшее в план по сроку:
 * - «В ожидании» (ждём внешнее, срок необязателен);
 * - «В процессе» / «На проверке» только если срок задан, но вне горизонта.
 * Без срока в работе — не фон, смотреть на доске.
 */
export function isBackgroundTask(
  columnTitle: string,
  dueDate: string | null,
  horizon: PlanHorizon,
  ref: Date = new Date(),
  kind: CardKind = "task",
): boolean {
  if (kind === "meeting" || isMeetingsColumnTitle(columnTitle)) return false;
  if (isInPlan(columnTitle, dueDate, horizon, ref, kind)) return false;

  const col = columnKind(columnTitle);
  if (col === "waiting") return true;
  if (col === "doing" || col === "review") return !!dueDate;
  return false;
}

export function isMeetingsColumnTitle(title: string): boolean {
  return title.trim().toLowerCase() === MEETINGS_COLUMN_TITLE.toLowerCase();
}

export function normalizeCardKind(raw: unknown): CardKind {
  return raw === "meeting" ? "meeting" : "task";
}

export function normalizeMeetingStatus(
  kind: CardKind,
  raw: unknown,
): MeetingStatus | null {
  if (kind !== "meeting") return null;
  if (raw === "done" || raw === "cancelled" || raw === "scheduled") return raw;
  return "scheduled";
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function parseHhMm(raw: string): number | null {
  const m = TIME_RE.exec(raw.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function formatHhMm(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60) % 24;
  const min = totalMinutes % 60;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

export function endFromStartAndDuration(startTime: string, durationMin: number): string | null {
  const start = parseHhMm(startTime);
  if (start === null || durationMin <= 0) return null;
  const end = start + durationMin;
  if (end > 24 * 60 - 1) return null;
  return formatHhMm(end);
}

export function durationMinutes(startTime: string, endTime: string): number | null {
  const a = parseHhMm(startTime);
  const b = parseHhMm(endTime);
  if (a === null || b === null || b <= a) return null;
  return b - a;
}

export function formatMeetingRange(startTime: string | null, endTime: string | null): string | null {
  if (!startTime) return null;
  if (!endTime) return startTime;
  return `${startTime}–${endTime}`;
}

/** Локальные дата+время браузера → ISO UTC. */
export function localPartsToUtcIso(date: string, time: string): string | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  const tm = TIME_RE.exec(time.trim());
  if (!dm || !tm) return null;
  const dt = new Date(
    Number(dm[1]),
    Number(dm[2]) - 1,
    Number(dm[3]),
    Number(tm[1]),
    Number(tm[2]),
    0,
    0,
  );
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString();
}

export function utcIsoToLocalParts(iso: string): { date: string; time: string } | null {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  return {
    date: toIsoDate(dt),
    time: formatHhMm(dt.getHours() * 60 + dt.getMinutes()),
  };
}

/** Локальная дата встречи для календаря/плана (пояс зрителя). */
export function meetingLocalDate(
  card: Pick<CardData, "startsAt" | "dueDate">,
): string | null {
  if (card.startsAt) {
    const dt = new Date(card.startsAt);
    if (!Number.isNaN(dt.getTime())) return toIsoDate(dt);
  }
  return card.dueDate;
}

export function formatMeetingRangeForCard(
  card: Pick<CardData, "startsAt" | "endsAt" | "startTime" | "endTime">,
): string | null {
  if (card.startsAt) {
    const s = utcIsoToLocalParts(card.startsAt);
    const e = card.endsAt ? utcIsoToLocalParts(card.endsAt) : null;
    if (!s) return null;
    if (!e) return s.time;
    if (s.date === e.date) return `${s.time}–${e.time}`;
    return `${s.time}–${e.time}`;
  }
  return formatMeetingRange(card.startTime, card.endTime);
}

/** Встречи в плане/календаре дня: scheduled в горизонте (локальная дата зрителя). */
export function isMeetingInPlan(
  card: Pick<CardData, "kind" | "dueDate" | "meetingStatus" | "startsAt">,
  horizon: PlanHorizon,
  ref: Date = new Date(),
): boolean {
  if (card.kind !== "meeting") return false;
  if (card.meetingStatus && card.meetingStatus !== "scheduled") return false;
  return dueInHorizon(meetingLocalDate(card), horizon, ref);
}

export function sortMeetingsByTime<
  T extends { startsAt: string | null; startTime: string | null; title: string },
>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const ta = a.startsAt ?? (a.startTime ? `9999-99-99T${a.startTime}:00Z` : "9999");
    const tb = b.startsAt ?? (b.startTime ? `9999-99-99T${b.startTime}:00Z` : "9999");
    if (ta !== tb) return ta < tb ? -1 : 1;
    return a.title.localeCompare(b.title, "ru");
  });
}

export function parseTasksView(raw: string | null): TasksView {
  if (raw === "list") return "table";
  if (raw === "recurring" || raw === "rules") return raw;
  if (raw === "board" || raw === "digest" || raw === "analytics" || raw === "plan" || raw === "calendar" || raw === "table") {
    return raw;
  }
  return "plan";
}

/** Сессия доски = пользователь Office (id = UUID). */
export function sessionFromOfficeUser(user: {
  id: string;
  email: string;
  name: string;
  first_name?: string;
  role: string;
}): { id: string; username: string; name: string; role: "admin" | "user" } {
  const email = user.email.trim().toLowerCase();
  const short = (user.first_name || "").trim();
  return {
    id: user.id,
    username: email,
    name: short || user.name || email,
    role: user.role === "admin" || user.role === "integrator" ? "admin" : "user",
  };
}

/** Открытые просроченные задачи пользователя (без встреч и закрытых колонок). */
export function overdueCardsFor(columns: ColumnData[], userId: string): CardData[] {
  const out: CardData[] = [];
  for (const col of columns) {
    for (const card of col.cards) {
      if (columnKind(card.foreign?.statusTitle ?? col.title) === "done") continue;
      if (card.kind === "meeting" || dueState(card.dueDate) !== "overdue") continue;
      if (card.assignees.some((a) => a.id === userId)) out.push(card);
    }
  }
  return out.sort((x, y) => (x.dueDate ?? "").localeCompare(y.dueDate ?? ""));
}

/** Id «Мои» = Office UUID сессии. */
export function boardUserIdForSession(session: { id: string } | null): string | null {
  return session?.id ?? null;
}
