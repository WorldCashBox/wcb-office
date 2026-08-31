export type Priority = 1 | 2 | 3 | 4 | 5;

export type Assignee = {
  id: string;
  name: string;
  email: string | null;
  avatarColor: string;
};

export type Subtask = {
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

export type CardData = {
  id: string;
  columnId: string;
  projectId: string | null;
  projectIds: string[];
  title: string;
  description: string | null;
  priority: Priority;
  dueDate: string | null;
  order: number;
  assignees: Assignee[];
  subtasks: Subtask[];
  attachments: Attachment[];
};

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
  projects: ProjectData[];
  columns: ColumnData[];
  users: Assignee[];
};

export type Filters = {
  search: string;
  assigneeId: string | null;
  projectId: string | null;
  priority: Priority | null;
  overdueOnly: boolean;
};

export type CommentData = {
  id: string;
  cardId: string;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: number;
};

export type SessionUser = {
  id: string;
  username: string;
  name: string;
  role: "admin" | "user";
};

export const BOARD_ID = "board-main";

export const PRIORITY_MIN = 1;
export const PRIORITY_MAX = 5;
export const PRIORITY_DEFAULT: Priority = 3;
export const PRIORITY_LEVELS: Priority[] = [5, 4, 3, 2, 1];
export const MAX_ASSIGNEES = 2;

export const PRIORITIES: Record<
  Priority,
  { label: string; short: string; color: string; bg: string; dot: string }
> = {
  1: { label: "1 — минимальный", short: "1", color: "#71717a", bg: "rgba(113,113,122,0.12)", dot: "#71717a" },
  2: { label: "2 — низкий", short: "2", color: "#10b981", bg: "rgba(16,185,129,0.12)", dot: "#10b981" },
  3: { label: "3 — обычный", short: "3", color: "#f59e0b", bg: "rgba(245,158,11,0.12)", dot: "#f59e0b" },
  4: { label: "4 — важный", short: "4", color: "#f97316", bg: "rgba(249,115,22,0.14)", dot: "#f97316" },
  5: { label: "5 — срочно", short: "5", color: "#ef4444", bg: "rgba(239,68,68,0.14)", dot: "#ef4444" },
};
