export type Priority = 1 | 2 | 3 | 4 | 5;

export type Assignee = {
  id: string;
  name: string;
  email: string | null;
  avatarColor: string;
};

export type Subtask = {
  completedAt: number | null;
  completedById: string | null;
  completedByName: string | null;
  id: string;
  title: string;
  done: boolean;
  order: number;
};

export type Attachment = {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  createdAt: number;
};

export type ProjectStatus = "active" | "paused" | "done";

export type ProjectData = {
  id: string;
  boardId: string;
  title: string;
  description: string | null;
  url: string | null;
  status: ProjectStatus;
  color: string;
  order: number;
  taskCount: number;
};

export type TagData = {
  id: string;
  boardId: string;
  name: string;
  color: string;
  order: number;
  archived: boolean;
};

export type CustomFieldType = "text" | "number" | "date" | "checkbox" | "select";

export type CustomFieldData = {
  id: string;
  boardId: string;
  name: string;
  type: CustomFieldType;
  options: string[];
  order: number;
  archived: boolean;
};

export type CustomFieldFilter = {
  operator: "contains" | "equals" | "range" | "empty";
  value?: string;
  min?: string;
  max?: string;
};

export type CardKind = "task" | "meeting";
export type MeetingStatus = "scheduled" | "done" | "cancelled";

export type CardData = {
  id: string;
  columnId: string;
  projectId: string | null;
  projectIds: string[];
  tags: TagData[];
  customFieldValues: Record<string, string>;
  title: string;
  description: string | null;
  priority: Priority;
  dueDate: string | null;
  stale?: boolean;
  /** Оценка в минутах (ввод «3д 2ч», день = 8 ч) */
  estimateMin: number | null;
  /** Клиент из модуля «Клиенты» (id в Office); null, если не привязан. */
  clientId?: string | null;
  catalogItem?: import("@/lib/products").CatalogItem | null;
  kind: CardKind;
  startTime: string | null;
  endTime: string | null;
  startsAt: string | null;
  endsAt: string | null;
  workBlock?: { startsAt: string; endsAt: string } | null;
  meetingStatus: MeetingStatus | null;
  order: number;
  /** Кто создал карточку; null у старых. */
  author?: { name: string; createdAt: number } | null;
  assignees: Assignee[];
  subtasks: Subtask[];
  attachments: Attachment[];
  /** Задача подана нашим отделом в другой: живёт на его доске, здесь только отслеживание. */
  foreign?: { department: string; departmentTitle: string; statusTitle: string; submittedBy: string | null };
};

/** Колонка «Отправлено в другие отделы» (только чтение). */
export const isSentColumnId = (id: string) => id.startsWith("sent:");

export type ColumnData = {
  id: string;
  boardId: string;
  title: string;
  order: number;
  color: string | null;
  cards: CardData[];
};

export type BoardData = {
  id: string;
  title: string;
  /** all — сводка всех отделов (руководство). */
  scope?: "all";
  projects: ProjectData[];
  tags: TagData[];
  customFields: CustomFieldData[];
  columns: ColumnData[];
  users: Assignee[];
};

export const ISSUE_LABELS = {
  overdue: "Просроченные",
  unassigned: "Без исполнителя",
  undated: "Без срока",
  stale: "Без обновлений",
} as const;
export type TaskIssue = keyof typeof ISSUE_LABELS;

export type Filters = {
  search: string;
  assigneeId: string | null;
  projectId: string | null;
  priority: Priority | null;
  issue: TaskIssue | null;
  dueFrom: string;
  dueTo: string;
  tagIds: string[];
  customFieldFilters: Record<string, CustomFieldFilter>;
};

export type CommentData = {
  id: string;
  cardId: string;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: number;
};

export type ActivityItem = {
  id: string;
  boardId: string;
  cardId: string | null;
  actorId: string | null;
  actorName: string;
  action: string;
  message: string;
  meta: Record<string, unknown> | null;
  createdAt: number;
};

export type TasksView = "plan" | "board" | "table" | "calendar" | "digest" | "analytics" | "recurring" | "rules";

export type SessionUser = {
  id: string;
  username: string;
  name: string;
  role: "admin" | "user";
};

export const BOARD_ID = "board-main";
export const MEETINGS_COLUMN_TITLE = "Встречи";
export const DEFAULT_MEETING_DURATION_MIN = 60;

export const MEETING_STATUS_LABEL: Record<MeetingStatus, string> = {
  scheduled: "Запланирована",
  done: "Состоялась",
  cancelled: "Отменена",
};

export const PRIORITY_MIN = 1;
export const PRIORITY_MAX = 5;
export const PRIORITY_DEFAULT: Priority = 3;
export const PRIORITY_LEVELS: Priority[] = [5, 4, 3, 2, 1];

export const PRIORITIES: Record<
  Priority,
  { label: string; short: string; color: string; bg: string; dot: string }
> = {
  1: {
    label: "1 — минимальный",
    short: "1",
    color: "var(--prio-1)",
    bg: "var(--prio-1-bg)",
    dot: "var(--prio-1)",
  },
  2: {
    label: "2 — низкий",
    short: "2",
    color: "var(--prio-2)",
    bg: "var(--prio-2-bg)",
    dot: "var(--prio-2)",
  },
  3: {
    label: "3 — обычный",
    short: "3",
    color: "var(--prio-3)",
    bg: "var(--prio-3-bg)",
    dot: "var(--prio-3)",
  },
  4: {
    label: "4 — важный",
    short: "4",
    color: "var(--prio-4)",
    bg: "var(--prio-4-bg)",
    dot: "var(--prio-4)",
  },
  5: {
    label: "5 — срочно",
    short: "5",
    color: "var(--prio-5)",
    bg: "var(--prio-5-bg)",
    dot: "var(--prio-5)",
  },
};

/** `done` в API = архив в UI (без soft-delete в схеме). */
export const PROJECT_STATUSES: Record<
  ProjectStatus,
  { label: string; color: string; bg: string }
> = {
  active: {
    label: "Активный",
    color: "var(--ok, #1a7f4b)",
    bg: "color-mix(in srgb, var(--ok, #1a7f4b) 14%, transparent)",
  },
  paused: {
    label: "На паузе",
    color: "var(--prio-3)",
    bg: "var(--prio-3-bg)",
  },
  done: {
    label: "Архив",
    color: "var(--muted)",
    bg: "color-mix(in srgb, var(--muted) 14%, transparent)",
  },
};
