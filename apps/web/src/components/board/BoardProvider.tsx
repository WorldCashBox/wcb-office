"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useSearchParams } from "next/navigation";
import { ISSUE_LABELS } from "@/lib/tasks/types";
import { tasksFetch } from "@/lib/tasks/api";
import type { CatalogSelection } from "@/lib/products";
import type {
  Assignee,
  Attachment,
  BoardData,
  CardData,
  CardKind,
  ColumnData,
  CustomFieldData,
  CustomFieldFilter,
  CustomFieldType,
  Filters,
  ProjectData,
  SessionUser,
  Subtask,
  TagData,
  TaskIssue,
} from "@/lib/tasks/types";
import {
  boardUserIdForSession,
  cardHasNoProjects,
  cardMatchesProjectFilter,
  columnKind,
  dueState,
  getCardProjectIds,
  isMeetingsColumnTitle,
  meetingLocalDate,
  normalizeCardKind,
  normalizeMeetingStatus,
  normalizePriority,
  normalizeProjectUrl,
  sortCardsByPriority,
  toIsoDate,
} from "@/lib/tasks/utils";

async function cardSaveError(response: Response | null, fallback: string): Promise<string> {
  if (!response) return fallback;
  const data = await response.json().catch(() => null);
  const error = data?.error;
  if (typeof error === "string" && error) return error;

  const fields = error?.fieldErrors;
  const descriptionError = fields?.description?.[0];
  if (typeof descriptionError === "string" && descriptionError.startsWith("Описание задачи")) {
    return descriptionError;
  }

  const labels: Record<string, string> = {
    columnId: "статус",
    title: "название",
    description: "описание",
    dueDate: "срок",
    estimateMin: "оценка трудозатрат",
    clientId: "клиент",
    priority: "приоритет",
    projectIds: "проекты",
    tagIds: "теги",
    customFieldValues: "дополнительные поля",
    workBlock: "рабочий блок",
  };
  const invalidFields = fields ? Object.keys(fields).map((key) => labels[key]).filter(Boolean) : [];
  return invalidFields.length ? `Проверьте поля задачи: ${invalidFields.join(", ")}` : fallback;
}

export type TaskScope = "all" | "mine" | "today" | "upcoming";

type ReorderPayload = { id: string; columnId: string; order: number }[];

export type CreateIntent = {
  title?: string;
  schedule?: import("@/lib/maintenance").MaintenancePlan;
  repeat?: boolean;
  clientId?: string | null;
  kind: CardKind;
  /** Предзаполненная дата (календарь / план). */
  dueDate?: string | null;
  /** Колонка, в которую создаётся задача (кнопка внизу колонки). */
  columnId?: string | null;
};

type CardPatch = Partial<
  Pick<
    CardData,
    | "title"
    | "description"
    | "priority"
    | "dueDate"
    | "estimateMin"
    | "clientId"
    | "projectId"
    | "projectIds"
    | "kind"
    | "startTime"
    | "endTime"
    | "startsAt"
    | "endsAt"
    | "workBlock"
    | "meetingStatus"
    | "columnId"
  >
> & {
  catalogItem?: CatalogSelection | null;
  durationMin?: number;
  dueDateReason?: string;
  tagIds?: string[];
  customFieldValues?: Record<string, string>;
};

export type CreateCardInput = {
  kind: CardKind;
  title: string;
  description?: string | null;
  dueDate?: string | null;
  estimateMin?: number | null;
  clientId?: string | null;
  catalogItem?: CatalogSelection | null;
  startTime?: string | null;
  endTime?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  durationMin?: number | null;
  priority?: CardData["priority"];
  projectIds?: string[];
  assigneeIds?: string[];
  subtaskTitles?: string[];
  columnId?: string;
  tagIds?: string[];
  customFieldValues?: Record<string, string>;
};

export type SubmitToDepartmentInput = {
  department: string;
  departmentTitle: string;
  title: string;
  description?: string | null;
  dueDate?: string | null;
  estimateMin?: number | null;
  clientId?: string | null;
  catalogItem?: CatalogSelection | null;
  subtaskTitles?: string[];
  priority?: CardData["priority"];
};

type BoardContextValue = {
  board: BoardData;
  filters: Filters;
  taskScope: TaskScope;
  hasActiveFilters: boolean;
  filterStats: { visible: number; total: number; issues: Record<TaskIssue, number> };
  /** ID ответственного на доске для текущего пользователя (Ваня, Дима/logos). */
  myBoardUserId: string | null;
  /** Карточка проходит текущие фильтры тулбара. */
  matchesFilters: (card: CardData) => boolean;
  /** Видимые карточки с учётом фильтров (для рендера). */
  visibleCardsByColumn: (columnId: string) => CardData[];
  /** Колонки доски без «Встречи». */
  boardColumns: ColumnData[];
  selectedCardId: string | null;
  selectCard: (id: string | null) => void;
  selectedProjectId: string | null;
  selectProject: (id: string | null) => void;
  createIntent: CreateIntent | null;
  openCreate: (intent: CreateIntent) => void;
  closeCreate: () => void;
  toast: { message: string; tone: "error" | "success" } | null;
  clearToast: () => void;

  // Filters
  setFilters: (f: Partial<Filters>) => void;
  resetFilters: () => void;

  // Column ops
  addColumn: (title: string) => Promise<void>;
  renameColumn: (id: string, title: string) => Promise<void>;
  deleteColumn: (id: string) => Promise<void>;
  moveColumn: (activeId: string, overId: string) => Promise<void>;

  // Card ops
  addCard: (columnId: string, title: string, projectIds?: string[] | null, dueDate?: string) => Promise<string>;
  addMeeting: (input: {
    title: string;
    dueDate: string;
    startTime: string;
    endTime?: string | null;
    startsAt?: string | null;
    endsAt?: string | null;
    durationMin?: number | null;
    projectIds?: string[] | null;
    description?: string | null;
    priority?: CardData["priority"];
  }) => Promise<string>;
  createCard: (input: CreateCardInput) => Promise<string>;
  /** Подать задачу в другой отдел: она живёт на его доске, здесь не появляется. */
  submitToDepartment: (input: SubmitToDepartmentInput) => Promise<string | null>;
  updateCard: (id: string, patch: CardPatch) => Promise<boolean>;
  deleteCard: (id: string) => Promise<boolean>;
  moveCard: (cardId: string, toColumnId: string, toIndex: number) => Promise<void>;

  // Assignees
  addAssignee: (cardId: string, userId: string) => Promise<boolean>;
  removeAssignee: (cardId: string, userId: string) => Promise<void>;

  // Subtasks
  addSubtask: (cardId: string, title: string) => Promise<void>;
  addChecklist: (cardId: string, titles: string[]) => Promise<number | null>;
  reorderChecklist: (cardId: string, ids: string[]) => Promise<boolean>;
  updateSubtask: (id: string, patch: Partial<Pick<Subtask, "title" | "done">>) => Promise<boolean>;
  deleteSubtask: (id: string) => Promise<void>;

  // Attachments
  uploadAttachment: (cardId: string, file: File) => Promise<boolean>;
  deleteAttachment: (attachmentId: string) => Promise<void>;

  // Projects
  addProject: (data: {
    title: string;
    description?: string | null;
    url?: string | null;
    status?: ProjectData["status"];
  }) => Promise<string | null>;
  updateProject: (
    id: string,
    patch: Partial<Pick<ProjectData, "title" | "description" | "url" | "status" | "color">>,
  ) => Promise<boolean>;
  deleteProject: (id: string) => Promise<void>;
  createTag: (name: string) => Promise<TagData | null>;
  updateTag: (id: string, patch: { name?: string; archived?: boolean }) => Promise<boolean>;
  createCustomField: (data: {
    name: string;
    type: CustomFieldType;
    options?: string[];
  }) => Promise<CustomFieldData | null>;
  updateCustomField: (
    id: string,
    patch: { name?: string; archived?: boolean },
  ) => Promise<boolean>;
  /** Drop a tag/field nobody uses (server refuses if it is still in use). */
  discardUnusedTag: (id: string) => Promise<void>;
  discardUnusedCustomField: (id: string) => Promise<void>;
};

const BoardContext = createContext<BoardContextValue | null>(null);

const EMPTY_FILTERS: Filters = {
  search: "",
  assigneeId: null,
  projectId: null,
  priority: null,
  issue: null,
  dueFrom: "",
  dueTo: "",
  tagIds: [],
  customFieldFilters: {},
};

/**
 * Tags and custom fields exist only while some card uses them; mirrors the
 * server-side pruning so the board does not show dead entries until reload.
 */
function pruneUnusedMetadata(b: BoardData, tagIds: string[], fieldIds: string[]): BoardData {
  if (!tagIds.length && !fieldIds.length) return b;
  const cards = b.columns.flatMap((c) => c.cards);
  const usedTags = new Set(cards.flatMap((c) => c.tags.map((t) => t.id)));
  const usedFields = new Set(
    cards.flatMap((c) =>
      Object.entries(c.customFieldValues ?? {})
        .filter(([, v]) => v !== "")
        .map(([k]) => k),
    ),
  );
  const dropTags = new Set(tagIds.filter((id) => !usedTags.has(id)));
  const dropFields = new Set(fieldIds.filter((id) => !usedFields.has(id)));
  if (!dropTags.size && !dropFields.size) return b;
  return {
    ...b,
    tags: b.tags.filter((t) => !dropTags.has(t.id)),
    customFields: b.customFields.filter((f) => !dropFields.has(f.id)),
  };
}

function filledFieldIds(card: CardData): string[] {
  return Object.entries(card.customFieldValues ?? {})
    .filter(([, v]) => v !== "")
    .map(([k]) => k);
}

function recountProjects(board: BoardData): BoardData {
  const counts = new Map<string, number>();
  for (const col of board.columns) {
    for (const card of col.cards) {
      for (const projectId of getCardProjectIds(card)) {
        counts.set(projectId, (counts.get(projectId) ?? 0) + 1);
      }
    }
  }
  return {
    ...board,
    projects: board.projects.map((p) => ({ ...p, taskCount: counts.get(p.id) ?? 0 })),
  };
}

export function BoardProvider({
  initialBoard,
  sessionUser = null,
  organizationId,
  children,
}: {
  initialBoard: BoardData;
  sessionUser?: SessionUser | null;
  organizationId: string;
  children: ReactNode;
}) {
  const [board, setBoard] = useState<BoardData>(initialBoard);
  useEffect(() => {
    const refresh = () => { void tasksFetch("boards/current").then(r => r.ok ? r.json() : null).then(data => {
      if (data) setBoard(data as BoardData);
    }).catch(() => {}); };
    window.addEventListener("task-policy-changed", refresh);
    return () => window.removeEventListener("task-policy-changed", refresh);
  }, []);
  useEffect(() => {
    const clearStale = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      setBoard(board => ({ ...board, columns: board.columns.map(column => ({ ...column,
        cards: column.cards.map(card => card.id === id ? { ...card, stale: false } : card) })) }));
    };
    window.addEventListener("task:updated", clearStale);
    return () => window.removeEventListener("task:updated", clearStale);
  }, []);
  const issueStorageKey = "office.tasks.issue." + JSON.stringify([organizationId, initialBoard.id, sessionUser?.id]);
  const [filterState, setFiltersState] = useState<Filters>(() => {
    try {
      const issue = localStorage.getItem(issueStorageKey);
      if (issue && Object.hasOwn(ISSUE_LABELS, issue)) return { ...EMPTY_FILTERS, issue: issue as TaskIssue };
    } catch { /* Storage may be unavailable. */ }
    return EMPTY_FILTERS;
  });
  const searchParams = useSearchParams();
  const projectId = searchParams.get("projectFilter");
  const filters = useMemo(() => ({ ...filterState, projectId }), [filterState, projectId]);
  const selectedCardId = searchParams.get("card");
  const requestedScope = searchParams.get("scope");
  const taskScope: TaskScope =
    requestedScope === "mine" || requestedScope === "today" || requestedScope === "upcoming"
      ? requestedScope
      : "all";
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [createIntent, setCreateIntent] = useState<CreateIntent | null>(null);
  const [toast, setToast] = useState<{ message: string; tone: "error" | "success" } | null>(null);
  const clearToast = useCallback(() => setToast(null), []);

  // Ссылка на актуальный борд для debounce-сейвов
  const boardRef = useRef(board);
  boardRef.current = board;

  const selectCard = useCallback((id: string | null) => {
    const url = new URL(window.location.href);
    if (id) {
      url.searchParams.set("card", id);
      url.searchParams.delete("project");
    } else {
      url.searchParams.delete("card");
    }
    if (url.href !== window.location.href) window.history.replaceState(null, "", url);
    if (id) {
      setCreateIntent(null);
      setSelectedProjectId(null);
    }
  }, []);

  const selectProject = useCallback((id: string | null) => {
    setSelectedProjectId(id);
    if (id) {
      selectCard(null);
      setCreateIntent(null);
    }
  }, [selectCard]);

  const openCreate = useCallback((intent: CreateIntent) => {
    setCreateIntent(intent);
    selectCard(null);
    setSelectedProjectId(null);
  }, [selectCard]);

  const closeCreate = useCallback(() => setCreateIntent(null), []);

  const replaceBoard = useCallback((updater: (b: BoardData) => BoardData) => {
    setBoard((prev) => updater(prev));
  }, []);

  const restoreBoard = useCallback((snapshot: BoardData) => {
    setBoard(snapshot);
  }, []);

  const apiError = useCallback((message = "Не удалось сохранить изменения") => {
    setToast({ message, tone: "error" });
  }, []);

  const apiSuccess = useCallback((message: string) => {
    setToast({ message, tone: "success" });
  }, []);

  const setFilters = useCallback((f: Partial<Filters>) => {
    if (f.issue !== undefined) {
      try {
        if (f.issue) localStorage.setItem(issueStorageKey, f.issue);
        else localStorage.removeItem(issueStorageKey);
      } catch { /* Filtering also works without storage. */ }
    }
    const { projectId, ...rest } = f;
    if (projectId !== undefined) {
      const url = new URL(window.location.href);
      if (projectId) url.searchParams.set("projectFilter", projectId);
      else url.searchParams.delete("projectFilter");
      if (url.href !== window.location.href) window.history.replaceState(null, "", url);
    }
    if (Object.keys(rest).length) setFiltersState((prev) => ({ ...prev, ...rest }));
  }, [issueStorageKey]);

  const resetFilters = useCallback(() => {
    const url = new URL(window.location.href);
    url.searchParams.delete("scope");
    url.searchParams.delete("filter");
    if (url.href !== window.location.href) window.history.replaceState(null, "", url);
    setFiltersState(EMPTY_FILTERS);
    setFilters({ projectId: null, issue: null });
  }, [setFilters]);

  const doneColumnIds = useMemo(
    () => new Set(board.columns.filter((c) => columnKind(c.title) === "done").map((c) => c.id)),
    [board.columns],
  );

  const myBoardUserId = useMemo(
    () => boardUserIdForSession(sessionUser),
    [sessionUser],
  );

  const matchesContext = useCallback(
    (card: CardData): boolean => {
      if (taskScope === "mine" && (!myBoardUserId || !card.assignees.some((a) => a.id === myBoardUserId))) {
        return false;
      }
      if (taskScope === "today" || taskScope === "upcoming") {
        const date = card.kind === "meeting" ? meetingLocalDate(card) : card.dueDate;
        const today = toIsoDate(new Date());
        if (!date || doneColumnIds.has(card.columnId) || card.meetingStatus === "cancelled" || card.meetingStatus === "done") {
          return false;
        }
        if (taskScope === "today" ? date !== today : date <= today) return false;
      }
      if (filters.search.trim()) {
        const q = filters.search.trim().toLocaleLowerCase();
        const fields = [
          card.id, card.title, card.description ?? "",
          ...card.assignees.map((person) => person.name),
          ...board.projects.filter((project) => cardMatchesProjectFilter(card, project.id)).map((project) => project.title),
          ...card.subtasks.map((item) => item.title),
        ];
        if (!fields.some((value) => value.toLocaleLowerCase().includes(q))) return false;
      }
      if (filters.assigneeId && !card.assignees.some((a) => a.id === filters.assigneeId))
        return false;
      const filterDate = card.kind === "meeting" ? meetingLocalDate(card) : card.dueDate;
      if ((filters.dueFrom || filters.dueTo) && (!filterDate || (filters.dueFrom && filterDate < filters.dueFrom) || (filters.dueTo && filterDate > filters.dueTo))) return false;
      if (filters.projectId === "__none__") {
        if (!cardHasNoProjects(card)) return false;
      } else if (filters.projectId && !cardMatchesProjectFilter(card, filters.projectId)) return false;
      if (filters.priority && card.priority !== filters.priority) return false;
      if (filters.tagIds.length && !filters.tagIds.some((id) => card.tags.some((tag) => tag.id === id))) {
        return false;
      }
      for (const [fieldId, filter] of Object.entries(filters.customFieldFilters)) {
        const value = card.customFieldValues[fieldId];
        if (filter.operator === "empty") {
          if (value !== undefined && value !== "") return false;
          continue;
        }
        if (value === undefined) return false;
        const field = board.customFields.find((item) => item.id === fieldId);
        if (filter.operator === "contains") {
          if (!value.toLocaleLowerCase().includes((filter.value ?? "").toLocaleLowerCase())) return false;
        } else if (filter.operator === "equals") {
          if (value !== filter.value) return false;
        } else if (filter.operator === "range" && field?.type === "number") {
          const number = Number(value);
          if (filter.min !== undefined && number < Number(filter.min)) return false;
          if (filter.max !== undefined && number > Number(filter.max)) return false;
        } else if (filter.operator === "range" && field?.type === "date") {
          if (filter.min && value < filter.min) return false;
          if (filter.max && value > filter.max) return false;
        } else {
          return false;
        }
      }
      return true;
    },
    [filters, board.projects, board.customFields, doneColumnIds, taskScope, myBoardUserId],
  );

  const hasIssue = useCallback((card: CardData, issue: TaskIssue) => {
    const done = card.foreign ? columnKind(card.foreign.statusTitle) === "done" : doneColumnIds.has(card.columnId);
    if (card.kind === "meeting" || done) return false;
    if (issue === "unassigned") return card.assignees.length === 0;
    if (issue === "undated") return !card.dueDate;
    if (issue === "stale") return Boolean(card.stale);
    return dueState(card.dueDate) === "overdue";
  }, [doneColumnIds]);

  const matchesFilters = useCallback((card: CardData) =>
    matchesContext(card) && (!filters.issue || hasIssue(card, filters.issue)),
  [matchesContext, filters.issue, hasIssue]);

  const hasActiveFilters = useMemo(
    () =>
      !!(
        taskScope !== "all" ||
        filters.dueFrom || filters.dueTo ||
        filters.search.trim() ||
        filters.assigneeId ||
        filters.projectId ||
        filters.priority ||
        filters.issue ||
        filters.tagIds.length > 0 ||
        Object.keys(filters.customFieldFilters).length > 0
      ),
    [filters, taskScope],
  );

  const filterStats = useMemo(() => {
    const issues = { overdue: 0, unassigned: 0, undated: 0, stale: 0 };
    const seen = new Set<string>();
    let total = 0;
    let visible = 0;
    for (const col of board.columns) {
      if (isMeetingsColumnTitle(col.title)) continue;
      for (const card of col.cards) {
        if (card.kind === "meeting" || seen.has(card.id)) continue;
        seen.add(card.id);
        total += 1;
        if (!matchesContext(card)) continue;
        if (!filters.issue || hasIssue(card, filters.issue)) visible += 1;
        for (const issue of Object.keys(issues) as TaskIssue[]) {
          if (hasIssue(card, issue)) issues[issue]++;
        }
      }
    }
    return { total, visible, issues };
  }, [board.columns, matchesContext, filters.issue, hasIssue]);

  const boardColumns = useMemo(
    () =>
      board.columns
        .filter((c) => !isMeetingsColumnTitle(c.title))
        .sort((a, b) => a.order - b.order),
    [board.columns],
  );

  const visibleCardsByColumn = useCallback(
    (columnId: string) => {
      const col = board.columns.find((c) => c.id === columnId);
      if (!col) return [];
      return sortCardsByPriority(
        col.cards.filter((card) => card.kind !== "meeting" && matchesFilters(card)),
      );
    },
    [board, matchesFilters],
  );

  const resortColumn = useCallback(
    async (columnId: string) => {
      let payload: ReorderPayload = [];
      replaceBoard((b) => ({
        ...b,
        columns: b.columns.map((c) => {
          if (c.id !== columnId) return c;
          const sorted = sortCardsByPriority(c.cards).map((card, i) => ({
            ...card,
            order: i,
          }));
          payload = sorted.map((card) => ({
            id: card.id,
            columnId,
            order: card.order,
          }));
          return { ...c, cards: sorted };
        }),
      }));
      if (payload.length === 0) return;
      const res = await tasksFetch("cards/reorder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cards: payload }),
      }).catch(() => null);
      if (!res?.ok) apiError();
    },
    [replaceBoard, apiError],
  );

  // ---------- Column ops ----------
  const addColumn = useCallback(async (title: string) => {
    const res = await tasksFetch("columns", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ boardId: boardRef.current.id, title }),
    });
    if (!res.ok) {
      apiError("Не удалось создать колонку");
      throw new Error("Не удалось создать колонку");
    }
    const created = (await res.json()) as ColumnData;
    replaceBoard((b) => ({
      ...b,
      columns: [...b.columns, { ...created, cards: [] }],
    }));
  }, [replaceBoard, apiError]);

  const renameColumn = useCallback(async (id: string, title: string) => {
    const snapshot = boardRef.current;
    replaceBoard((b) => ({
      ...b,
      columns: b.columns.map((c) => (c.id === id ? { ...c, title } : c)),
    }));
    const res = await tasksFetch(`columns/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    });
    if (!res.ok) {
      restoreBoard(snapshot);
      apiError();
    }
  }, [replaceBoard, restoreBoard, apiError]);

  const deleteColumn = useCallback(async (id: string) => {
    const snapshot = boardRef.current;
    const res = await tasksFetch(`columns/${id}`, { method: "DELETE" });
    if (!res.ok) {
      apiError("Не удалось удалить колонку");
      return;
    }
    const data = await res.json().catch(() => ({}));
    replaceBoard((b) => {
      const col = b.columns.find((c) => c.id === id);
      const neighbor = b.columns.find((c) => c.id === (data.movedTo ?? ""));
      const remaining = b.columns.filter((c) => c.id !== id);
      if (col && neighbor) {
        return {
          ...b,
          columns: remaining.map((c) =>
            c.id === neighbor.id ? { ...c, cards: [...c.cards, ...col.cards] } : c,
          ),
        };
      }
      return { ...b, columns: remaining };
    });
    void snapshot;
  }, [replaceBoard, apiError]);

  const moveColumn = useCallback(
    async (activeId: string, overId: string) => {
      const snapshot = boardRef.current;
      let payload: { id: string; order: number }[] = [];
      replaceBoard((b) => {
        const cols = [...b.columns].sort((a, c) => a.order - c.order);
        const from = cols.findIndex((c) => c.id === activeId);
        const to = cols.findIndex((c) => c.id === overId);
        if (from === -1 || to === -1) return b;
        const [moved] = cols.splice(from, 1);
        cols.splice(to, 0, moved!);
        const reordered = cols.map((c, i) => ({ ...c, order: i }));
        payload = reordered.map((c) => ({ id: c.id, order: c.order }));
        return { ...b, columns: reordered };
      });
      const res = await tasksFetch("columns/reorder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ columns: payload }),
      });
      if (!res.ok) {
        restoreBoard(snapshot);
        apiError();
      }
    },
    [replaceBoard, restoreBoard, apiError],
  );

  // ---------- Card ops ----------
  const addCard = useCallback(async (
    columnId: string,
    title: string,
    projectIds?: string[] | null,
    dueDate?: string | null,
    fields?: Pick<CreateCardInput, "description" | "estimateMin" | "clientId" | "catalogItem" | "priority" | "tagIds" | "customFieldValues" | "assigneeIds">,
  ) => {
    const ids = projectIds?.length ? projectIds : [];
    const res = await tasksFetch("cards", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ columnId, title, projectIds: ids, kind: "task", dueDate, ...fields }),
    });
    if (!res.ok) {
      const message = await cardSaveError(res, "Не удалось создать задачу");
      apiError(message);
      throw new Error(message);
    }
    const created = (await res.json()) as {
      id: string;
      priority: unknown;
      projectId?: string | null;
      projectIds?: string[];
      kind?: unknown;
      meetingStatus?: unknown;
    } & CardData;
    const resolvedIds = created.projectIds?.length ? created.projectIds : ids;
    const kind = normalizeCardKind(created.kind);
    const newCard: CardData = {
      ...created,
      projectIds: resolvedIds,
      projectId: resolvedIds[0] ?? created.projectId ?? null,
      priority: normalizePriority(created.priority),
      kind,
      startTime: created.startTime ?? null,
      endTime: created.endTime ?? null,
      startsAt: created.startsAt ?? null,
      endsAt: created.endsAt ?? null,
      meetingStatus: normalizeMeetingStatus(kind, created.meetingStatus),
      tags: created.tags ?? boardRef.current.tags.filter((tag) => fields?.tagIds?.includes(tag.id)),
      customFieldValues: created.customFieldValues ?? Object.fromEntries(
        Object.entries(fields?.customFieldValues ?? {}).filter(([, value]) => value !== ""),
      ),
      assignees: [],
      subtasks: [],
      attachments: [],
    };
    replaceBoard((b) =>
      recountProjects({
        ...b,
        columns: b.columns.map((c) =>
          c.id === columnId ? { ...c, cards: [...c.cards, newCard] } : c,
        ),
      }),
    );
    apiSuccess("Задача создана");
    await resortColumn(columnId);
    return newCard.id;
  }, [replaceBoard, apiError, apiSuccess, resortColumn]);

  const addMeeting = useCallback(
    async (input: {
      title: string;
      dueDate: string;
      startTime: string;
      endTime?: string | null;
      startsAt?: string | null;
      endsAt?: string | null;
      durationMin?: number | null;
      projectIds?: string[] | null;
      description?: string | null;
      priority?: CardData["priority"];
    }) => {
      const ids = input.projectIds?.length ? input.projectIds : [];
      const body: Record<string, unknown> = {
        title: input.title,
        kind: "meeting",
        dueDate: input.dueDate,
        startTime: input.startTime,
        projectIds: ids,
      };
      if (input.description !== undefined) body.description = input.description;
      if (input.priority !== undefined) body.priority = input.priority;
      if (input.startsAt) body.startsAt = input.startsAt;
      if (input.endsAt) body.endsAt = input.endsAt;
      if (input.endTime) body.endTime = input.endTime;
      else if (!input.endsAt) body.durationMin = input.durationMin ?? 60;

      const res = await tasksFetch("cards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        apiError("Не удалось создать встречу");
        throw new Error("Не удалось создать встречу");
      }
      const created = (await res.json()) as CardData & {
        priority: unknown;
        projectIds?: string[];
        kind?: unknown;
        meetingStatus?: unknown;
      };
      const resolvedIds = created.projectIds?.length ? created.projectIds : ids;
      const kind = normalizeCardKind(created.kind ?? "meeting");
      const newCard: CardData = {
        ...created,
        projectIds: resolvedIds,
        projectId: resolvedIds[0] ?? created.projectId ?? null,
        priority: normalizePriority(created.priority),
        kind,
        startTime: created.startTime ?? input.startTime,
        endTime: created.endTime ?? input.endTime ?? null,
        startsAt: created.startsAt ?? input.startsAt ?? null,
        endsAt: created.endsAt ?? input.endsAt ?? null,
        meetingStatus: normalizeMeetingStatus(kind, created.meetingStatus),
        tags: created.tags ?? [],
        customFieldValues: created.customFieldValues ?? {},
        assignees: [],
        subtasks: [],
        attachments: [],
      };

      replaceBoard((b) => {
        let columns = b.columns;
        const hasCol = columns.some((c) => c.id === newCard.columnId);
        if (!hasCol) {
          columns = [
            ...columns,
            {
              id: newCard.columnId,
              boardId: b.id,
              title: "Встречи",
              order: 100,
              color: "#0ea5e9",
              cards: [],
            },
          ];
        }
        return recountProjects({
          ...b,
          columns: columns.map((c) =>
            c.id === newCard.columnId ? { ...c, cards: [...c.cards, newCard] } : c,
          ),
        });
      });
      apiSuccess("Встреча создана");
      return newCard.id;
    },
    [replaceBoard, apiError, apiSuccess],
  );

  const updateCard = useCallback(
    async (id: string, patch: CardPatch) => {
      const snapshot = boardRef.current;
      replaceBoard((b) => {
        let columns = b.columns.map((c) => ({
          ...c,
          cards: c.cards.map((card) => {
            if (card.id !== id) return card;
            const { tagIds, catalogItem, ...cardPatch } = patch;
            const next: CardData = { ...card, ...cardPatch };
            if (catalogItem === null || patch.kind === "meeting" ||
                (card.catalogItem?.equipmentId && patch.clientId !== undefined && patch.clientId !== card.clientId)) {
              next.catalogItem = null;
            }
            if (tagIds !== undefined) {
              next.tags = tagIds
                .map((tagId) => b.tags.find((tag) => tag.id === tagId))
                .filter((tag): tag is TagData => Boolean(tag));
            }
            if (patch.projectIds !== undefined) {
              next.projectIds = patch.projectIds;
              next.projectId = patch.projectIds[0] ?? null;
            }
            if (patch.kind !== undefined) {
              next.kind = patch.kind;
              next.meetingStatus =
                patch.kind === "meeting"
                  ? (patch.meetingStatus ?? card.meetingStatus ?? "scheduled")
                  : null;
              if (patch.kind === "task") {
                next.startTime = null;
                next.endTime = null;
                next.startsAt = null;
                next.endsAt = null;
                next.meetingStatus = null;
              }
            }
            return next;
          }),
        }));

        // Если сервер перенесёт карточку в другую колонку — после ответа синхронизируем;
        // оптимистично оставляем на месте, кроме явного columnId в patch.
        if (patch.columnId) {
          let moved: CardData | undefined;
          columns = columns.map((c) => {
            const found = c.cards.find((card) => card.id === id);
            if (!found) return c;
            moved = { ...found, columnId: patch.columnId! };
            return { ...c, cards: c.cards.filter((card) => card.id !== id) };
          });
          if (moved) {
            columns = columns.map((c) =>
              c.id === patch.columnId ? { ...c, cards: [...c.cards, moved!] } : c,
            );
          }
        }

        const before = b.columns.flatMap((c) => c.cards).find((card) => card.id === id);
        const after = columns.flatMap((c) => c.cards).find((card) => card.id === id);
        const droppedTags =
          before && after && patch.tagIds !== undefined
            ? before.tags.map((t) => t.id).filter((t) => !after.tags.some((x) => x.id === t))
            : [];
        const droppedFields =
          before && after && patch.customFieldValues !== undefined
            ? filledFieldIds(before).filter((f) => !filledFieldIds(after).includes(f))
            : [];
        return pruneUnusedMetadata(recountProjects({ ...b, columns }), droppedTags, droppedFields);
      });
      const res = await tasksFetch(`cards/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      }).catch(() => null);
      if (!res?.ok) {
        restoreBoard(snapshot);
        apiError(await cardSaveError(res, "Не удалось сохранить изменения"));
        return false;
      }
      const updated = (await res.json()) as CardData & {
        columnId?: string;
        kind?: unknown;
        meetingStatus?: unknown;
        priority?: unknown;
      };
      // Синхронизация колонки после смены kind
      if (updated.columnId) {
        replaceBoard((b) => {
          let moved: CardData | undefined;
          let columns = b.columns.map((c) => {
            const found = c.cards.find((card) => card.id === id);
            if (!found) return c;
            const kind = normalizeCardKind(updated.kind ?? found.kind);
            moved = {
              ...found,
              ...updated,
              stale: false,
              columnId: updated.columnId!,
              kind,
              meetingStatus: normalizeMeetingStatus(kind, updated.meetingStatus ?? found.meetingStatus),
              priority: normalizePriority(updated.priority ?? found.priority),
              projectIds: found.projectIds,
              projectId: found.projectId,
              assignees: found.assignees,
              subtasks: found.subtasks,
              attachments: found.attachments,
            };
            return { ...c, cards: c.cards.filter((card) => card.id !== id) };
          });
          if (!moved) return b;
          const hasCol = columns.some((c) => c.id === updated.columnId);
          if (!hasCol) {
            columns = [
              ...columns,
              {
                id: updated.columnId!,
                boardId: b.id,
                title: "Встречи",
                order: 100,
                color: "#0ea5e9",
                cards: [],
              },
            ];
          }
          return recountProjects({
            ...b,
            columns: columns.map((c) =>
              c.id === updated.columnId ? { ...c, cards: [...c.cards, moved!] } : c,
            ),
          });
        });
      }
      if (patch.priority !== undefined) {
        const colId = boardRef.current.columns.find((c) =>
          c.cards.some((card) => card.id === id),
        )?.id;
        if (colId) await resortColumn(colId);
      }
      return true;
    },
    [replaceBoard, restoreBoard, apiError, resortColumn],
  );

  const deleteCard = useCallback(async (id: string) => {
    const snapshot = boardRef.current;
    replaceBoard((b) => {
      const gone = b.columns.flatMap((c) => c.cards).find((card) => card.id === id);
      const next = {
        ...b,
        columns: b.columns.map((c) => ({ ...c, cards: c.cards.filter((card) => card.id !== id) })),
      };
      return gone
        ? pruneUnusedMetadata(next, gone.tags.map((t) => t.id), filledFieldIds(gone))
        : next;
    });
    if (new URLSearchParams(window.location.search).get("card") === id) selectCard(null);
    const res = await tasksFetch(`cards/${id}`, { method: "DELETE" });
    if (!res.ok) {
      restoreBoard(snapshot);
      apiError("Не удалось удалить задачу");
      return false;
    }
    return true;
  }, [replaceBoard, restoreBoard, apiError, selectCard]);

  const moveCard = useCallback(
    async (cardId: string, toColumnId: string, toIndex: number) => {
      const snapshot = boardRef.current;
      let fromColumnId: string | null = null;
      let payload: ReorderPayload = [];
      replaceBoard((b) => {
        let movedCard: CardData | undefined;
        const cols = b.columns.map((c) => {
          if (c.cards.some((card) => card.id === cardId)) {
            movedCard = c.cards.find((card) => card.id === cardId);
            fromColumnId = c.id;
            return { ...c, cards: c.cards.filter((card) => card.id !== cardId) };
          }
          return c;
        });
        if (!movedCard) return b;
        const moved: CardData = { ...movedCard, columnId: toColumnId };
        cols.forEach((c) => {
          if (c.id === toColumnId) {
            const next = [...c.cards];
            next.splice(toIndex, 0, moved);
            c.cards = next;
          }
        });
        const result = { ...b, columns: cols };
        payload = [];
        for (const c of result.columns) {
          const wasTouched = c.id === toColumnId || c.id === fromColumnId;
          if (wasTouched) {
            c.cards = c.cards.map((card, i) => ({ ...card, order: i }));
            c.cards.forEach((card) =>
              payload.push({ id: card.id, columnId: c.id, order: card.order }),
            );
          }
        }
        return result;
      });
      if (payload.length) {
        const res = await tasksFetch("cards/reorder", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ cards: payload }),
        });
        if (!res.ok) {
          restoreBoard(snapshot);
          apiError(await cardSaveError(res, "Не удалось переместить задачу"));
          return;
        }
        if (fromColumnId !== toColumnId) {
          replaceBoard(b => ({ ...b, columns: b.columns.map(c => ({ ...c,
            cards: c.cards.map(card => card.id === cardId ? { ...card, stale: false } : card) })) }));
        }
        if (fromColumnId) await resortColumn(fromColumnId);
        if (toColumnId !== fromColumnId) await resortColumn(toColumnId);
      }
    },
    [replaceBoard, restoreBoard, apiError, resortColumn],
  );

  // ---------- Assignees ----------
  const addAssignee = useCallback(
    async (cardId: string, userId: string): Promise<boolean> => {
      const res = await tasksFetch(`cards/${cardId}/assignees`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId }),
      });
      if (res.status === 400) return false;
      if (!res.ok) {
        apiError("Не удалось назначить ответственного");
        return false;
      }
      const user = boardRef.current.users.find((u) => u.id === userId);
      if (!user) return false;
      const assignee: Assignee = {
        id: user.id,
        name: user.name,
        email: user.email,
        avatarColor: user.avatarColor,
      };
      replaceBoard((b) => ({
        ...b,
        columns: b.columns.map((c) => ({
          ...c,
          cards: c.cards.map((card) =>
            card.id === cardId
              ? { ...card, assignees: [...card.assignees, assignee] }
              : card,
          ),
        })),
      }));
      return true;
    },
    [replaceBoard, apiError],
  );

  const removeAssignee = useCallback(
    async (cardId: string, userId: string) => {
      const snapshot = boardRef.current;
      replaceBoard((b) => ({
        ...b,
        columns: b.columns.map((c) => ({
          ...c,
          cards: c.cards.map((card) =>
            card.id === cardId
              ? { ...card, assignees: card.assignees.filter((a) => a.id !== userId) }
              : card,
          ),
        })),
      }));
      const res = await tasksFetch(`cards/${cardId}/assignees?userId=${userId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        restoreBoard(snapshot);
        apiError();
      }
    },
    [replaceBoard, restoreBoard, apiError],
  );

  // ---------- Subtasks ----------
  const addSubtask = useCallback(async (cardId: string, title: string) => {
    const res = await tasksFetch("subtasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cardId, title }),
    });
    if (!res.ok) {
      apiError("Не удалось добавить подзадачу");
      return;
    }
    const created = (await res.json()) as Subtask;
    replaceBoard((b) => ({
      ...b,
      columns: b.columns.map((c) => ({
        ...c,
        cards: c.cards.map((card) =>
          card.id === cardId ? { ...card, subtasks: [...card.subtasks, created] } : card,
        ),
      })),
    }));
  }, [replaceBoard, apiError]);

  const saveChecklist = useCallback(async (cardId: string, method: string, body: object) => {
    try {
      const res = await tasksFetch(`cards/${cardId}/checklist`, { method, body: JSON.stringify(body) });
      if (!res.ok) throw new Error();
      const data = await res.json() as { subtasks: Subtask[]; added?: string[] };
      replaceBoard((b) => ({ ...b, columns: b.columns.map((col) => ({ ...col,
        cards: col.cards.map((card) => card.id === cardId ? { ...card, subtasks: data.subtasks } : card),
      })) }));
      return data;
    } catch {
      apiError("Не удалось сохранить чек-лист. Обновите страницу и повторите.");
      return null;
    }
  }, [replaceBoard, apiError]);
  const addChecklist = useCallback((cardId: string, titles: string[]) => saveChecklist(cardId, "POST", { titles }).then((data) => data ? (data.added?.length ?? 0) : null), [saveChecklist]);
  const reorderChecklist = useCallback((cardId: string, ids: string[]) => saveChecklist(cardId, "PATCH", { ids }).then(Boolean), [saveChecklist]);

  const submitToDepartment = useCallback(
    async (input: SubmitToDepartmentInput) => {
      const res = await tasksFetch("cards", {
        method: "POST",
        body: JSON.stringify({
          department: input.department,
          title: input.title,
          description: input.description ?? null,
          dueDate: input.dueDate ?? null,
          estimateMin: input.estimateMin ?? null,
          clientId: input.clientId ?? null,
          catalogItem: input.catalogItem,
          priority: input.priority,
          subtaskTitles: input.subtaskTitles ?? [],
        }),
      });
      if (!res.ok) throw new Error(await cardSaveError(res, "Не удалось отправить задачу в отдел"));
      apiSuccess(`Задача отправлена в отдел «${input.departmentTitle}»`);
      try {
        const created = (await res.json()) as { id?: string };
        return created.id ?? null;
      } catch {
        return null;
      }
    },
    [apiSuccess],
  );

  const createCard = useCallback(
    async (input: CreateCardInput) => {
      const projectIds = input.projectIds?.length ? input.projectIds : [];
      let id: string;

      if (input.kind === "meeting") {
        if (!input.dueDate || !input.startTime) {
          throw new Error("У встречи нужны дата и время начала");
        }
        id = await addMeeting({
          title: input.title,
          dueDate: input.dueDate,
          startTime: input.startTime,
          endTime: input.endTime,
          startsAt: input.startsAt,
          endsAt: input.endsAt,
          durationMin: input.durationMin,
          projectIds,
          description: input.description,
          priority: input.priority,
        });
      } else {
        const backlog =
          input.columnId ||
          boardRef.current.columns.find((c) => {
            const t = c.title.trim().toLowerCase();
            return t === "новое" || t === "backlog";
          })?.id ||
          boardRef.current.columns.find((c) => !isMeetingsColumnTitle(c.title))?.id;
        if (!backlog) throw new Error("Нет колонки для задачи");

        id = await addCard(backlog, input.title, projectIds, input.dueDate, {
          description: input.description,
          estimateMin: input.estimateMin,
          clientId: input.clientId,
          catalogItem: input.catalogItem,
          priority: input.priority,
          tagIds: input.tagIds,
          customFieldValues: input.customFieldValues,
          assigneeIds: input.assigneeIds,
        });
      }

      if (input.kind === "meeting" && (input.tagIds !== undefined || input.customFieldValues !== undefined)) {
        const saved = await updateCard(id, {
          tagIds: input.tagIds ?? [],
          customFieldValues: input.customFieldValues ?? {},
        });
        if (!saved) throw new Error("Не удалось сохранить теги и поля встречи");
      }

      for (const userId of input.assigneeIds ?? []) {
        await addAssignee(id, userId);
      }
      const titles = (input.subtaskTitles ?? []).map((t) => t.trim()).filter(Boolean);
      if (titles.length && (await addChecklist(id, titles)) === null) throw new Error("Не удалось сохранить чек-лист");
      return id;
    },
    [addMeeting, addCard, updateCard, addAssignee, addChecklist],
  );

  const updateSubtask = useCallback(
    async (id: string, patch: Partial<Pick<Subtask, "title" | "done">>) => {
      const snapshot = boardRef.current;
      replaceBoard((b) => ({
        ...b,
        columns: b.columns.map((c) => ({
          ...c,
          cards: c.cards.map((card) => ({
            ...card,
            subtasks: card.subtasks.map((s) => (s.id === id ? { ...s, ...patch } : s)),
          })),
        })),
      }));
      const res = await tasksFetch(`subtasks/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      }).catch(() => null);
      if (!res?.ok) {
        restoreBoard(snapshot);
        apiError();
        return false;
      }
      const saved = (await res.json()) as Subtask;
      replaceBoard((b) => ({
        ...b,
        columns: b.columns.map((c) => ({ ...c, cards: c.cards.map((card) => ({
          ...card, subtasks: card.subtasks.map((s) => s.id === id ? { ...s, ...saved } : s),
        })) })),
      }));
      return true;
    },
    [replaceBoard, restoreBoard, apiError],
  );

  const deleteSubtask = useCallback(async (id: string) => {
    const snapshot = boardRef.current;
    replaceBoard((b) => ({
      ...b,
      columns: b.columns.map((c) => ({
        ...c,
        cards: c.cards.map((card) => ({
          ...card,
          subtasks: card.subtasks.filter((s) => s.id !== id),
        })),
      })),
    }));
    const res = await tasksFetch(`subtasks/${id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) {
      restoreBoard(snapshot);
      apiError();
    }
  }, [replaceBoard, restoreBoard, apiError]);

  const uploadAttachment = useCallback(
    async (cardId: string, file: File): Promise<boolean> => {
      const form = new FormData();
      form.append("file", file);
      const res = await tasksFetch(`cards/${cardId}/attachments`, {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        apiError("Не удалось загрузить файл");
        return false;
      }
      const created = (await res.json()) as Attachment;
      replaceBoard((b) => ({
        ...b,
        columns: b.columns.map((c) => ({
          ...c,
          cards: c.cards.map((card) =>
            card.id === cardId
              ? { ...card, attachments: [...card.attachments, created] }
              : card,
          ),
        })),
      }));
      return true;
    },
    [replaceBoard, apiError],
  );

  const deleteAttachment = useCallback(
    async (attachmentId: string) => {
      const snapshot = boardRef.current;
      replaceBoard((b) => ({
        ...b,
        columns: b.columns.map((c) => ({
          ...c,
          cards: c.cards.map((card) => ({
            ...card,
            attachments: card.attachments.filter((a) => a.id !== attachmentId),
          })),
        })),
      }));
      const res = await tasksFetch(`attachments/${attachmentId}`, { method: "DELETE" });
      if (!res.ok) {
        restoreBoard(snapshot);
        apiError("Не удалось удалить файл");
      }
    },
    [replaceBoard, restoreBoard, apiError],
  );

  const addProject = useCallback(
    async (data: {
      title: string;
      description?: string | null;
      url?: string | null;
      status?: ProjectData["status"];
    }) => {
      const res = await tasksFetch("projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          boardId: boardRef.current.id,
          ...data,
          url: normalizeProjectUrl(data.url),
        }),
      });
      if (!res.ok) {
        let message = "Не удалось создать проект";
        try {
          const body = (await res.json()) as {
            error?: { fieldErrors?: { url?: string[] } };
          };
          if (body.error?.fieldErrors?.url?.length) {
            message = "Проверьте ссылку: нужен адрес вида https://example.com";
          }
        } catch {
          /* keep default */
        }
        apiError(message);
        return null;
      }
      const created = (await res.json()) as ProjectData;
      replaceBoard((b) => ({
        ...b,
        projects: [
          ...b.projects,
          { ...created, taskCount: 0 },
        ],
      }));
      apiSuccess("Проект создан");
      return created.id;
    },
    [replaceBoard, apiError, apiSuccess],
  );

  const updateProject = useCallback(
    async (
      id: string,
      patch: Partial<Pick<ProjectData, "title" | "description" | "url" | "status" | "color">>,
    ) => {
      const snapshot = boardRef.current;
      const body =
        "url" in patch ? { ...patch, url: normalizeProjectUrl(patch.url) } : patch;
      replaceBoard((b) => ({
        ...b,
        projects: b.projects.map((p) => (p.id === id ? { ...p, ...body } : p)),
      }));
      const res = await tasksFetch(`projects/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        restoreBoard(snapshot);
        let message = "Не удалось сохранить изменения";
        try {
          const errBody = (await res.json()) as {
            error?: { fieldErrors?: { url?: string[] } };
          };
          if (errBody.error?.fieldErrors?.url?.length) {
            message = "Проверьте ссылку: нужен адрес вида https://example.com";
          }
        } catch {
          /* keep default */
        }
        apiError(message);
        return false;
      }
      return true;
    },
    [replaceBoard, restoreBoard, apiError],
  );

  const deleteProject = useCallback(
    async (id: string) => {
      const snapshot = boardRef.current;
      replaceBoard((b) =>
        recountProjects({
          ...b,
          projects: b.projects.filter((p) => p.id !== id),
          columns: b.columns.map((c) => ({
            ...c,
            cards: c.cards.map((card) => {
              const ids = getCardProjectIds(card).filter((pid) => pid !== id);
              return {
                ...card,
                projectIds: ids,
                projectId: ids[0] ?? null,
              };
            }),
          })),
        }),
      );
      setSelectedProjectId((cur) => (cur === id ? null : cur));
      const res = await tasksFetch(`projects/${id}`, { method: "DELETE" });
      if (!res.ok) {
        restoreBoard(snapshot);
        apiError("Не удалось удалить проект");
      } else if (new URLSearchParams(window.location.search).get("projectFilter") === id) {
        setFilters({ projectId: null });
      }
    },
    [replaceBoard, restoreBoard, apiError, setFilters],
  );

  const createTag = useCallback(async (name: string): Promise<TagData | null> => {
    const res = await tasksFetch("tags", {
      method: "POST",
      body: JSON.stringify({ boardId: boardRef.current.id, name }),
    });
    if (!res.ok) {
      apiError(res.status === 409 ? "Тег с таким названием уже есть" : "Не удалось создать тег");
      return null;
    }
    const created = (await res.json()) as TagData;
    replaceBoard((b) => ({ ...b, tags: [...b.tags, created].sort((a, c) => a.order - c.order) }));
    return created;
  }, [replaceBoard, apiError]);

  const updateTag = useCallback(async (
    id: string,
    patch: { name?: string; archived?: boolean },
  ): Promise<boolean> => {
    const res = await tasksFetch(`tags/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      apiError(res.status === 409 ? "Тег с таким названием уже есть" : "Не удалось изменить тег");
      return false;
    }
    const updated = (await res.json()) as TagData;
    replaceBoard((b) => ({
      ...b,
      tags: b.tags.map((tag) => tag.id === id ? updated : tag),
      columns: b.columns.map((column) => ({
        ...column,
        cards: column.cards.map((card) => ({
          ...card,
          tags: card.tags.map((tag) => tag.id === id ? updated : tag),
        })),
      })),
    }));
    return true;
  }, [replaceBoard, apiError]);

  const createCustomField = useCallback(async (data: {
    name: string;
    type: CustomFieldType;
    options?: string[];
  }): Promise<CustomFieldData | null> => {
    const res = await tasksFetch("custom-fields", {
      method: "POST",
      body: JSON.stringify({ boardId: boardRef.current.id, ...data }),
    });
    if (!res.ok) {
      apiError(res.status === 409 ? "Поле с таким названием уже есть" : "Не удалось создать поле");
      return null;
    }
    const created = (await res.json()) as CustomFieldData;
    replaceBoard((b) => ({
      ...b,
      customFields: [...b.customFields, created].sort((a, c) => a.order - c.order),
    }));
    return created;
  }, [replaceBoard, apiError]);

  const updateCustomField = useCallback(async (
    id: string,
    patch: { name?: string; archived?: boolean },
  ): Promise<boolean> => {
    const res = await tasksFetch(`custom-fields/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      apiError(res.status === 409 ? "Поле с таким названием уже есть" : "Не удалось изменить поле");
      return false;
    }
    const updated = (await res.json()) as CustomFieldData;
    replaceBoard((b) => ({
      ...b,
      customFields: b.customFields.map((field) => field.id === id ? updated : field),
    }));
    return true;
  }, [replaceBoard, apiError]);

  const discardUnusedTag = useCallback(async (id: string) => {
    const res = await tasksFetch(`tags/${id}`, { method: "DELETE" });
    if (!res.ok) return;
    replaceBoard((b) => ({ ...b, tags: b.tags.filter((tag) => tag.id !== id) }));
  }, [replaceBoard]);

  const discardUnusedCustomField = useCallback(async (id: string) => {
    const res = await tasksFetch(`custom-fields/${id}`, { method: "DELETE" });
    if (!res.ok) return;
    replaceBoard((b) => ({ ...b, customFields: b.customFields.filter((f) => f.id !== id) }));
  }, [replaceBoard]);

  const value = useMemo<BoardContextValue>(
    () => ({
      board,
      filters,
      taskScope,
      hasActiveFilters,
      filterStats,
      myBoardUserId,
      matchesFilters,
      visibleCardsByColumn,
      boardColumns,
      selectedCardId,
      selectCard,
      selectedProjectId,
      selectProject,
      createIntent,
      openCreate,
      closeCreate,
      toast,
      clearToast,
      setFilters,
      resetFilters,
      addColumn,
      renameColumn,
      deleteColumn,
      moveColumn,
      addCard,
      addMeeting,
      createCard,
      submitToDepartment,
      updateCard,
      deleteCard,
      moveCard,
      addAssignee,
      removeAssignee,
      addSubtask,
      addChecklist,
      reorderChecklist,
      updateSubtask,
      deleteSubtask,
      uploadAttachment,
      deleteAttachment,
      addProject,
      updateProject,
      deleteProject,
      createTag,
      updateTag,
      createCustomField,
      updateCustomField,
      discardUnusedTag,
      discardUnusedCustomField,
    }),
    [
      board,
      filters,
      taskScope,
      hasActiveFilters,
      filterStats,
      myBoardUserId,
      matchesFilters,
      visibleCardsByColumn,
      boardColumns,
      selectedCardId,
      selectCard,
      selectedProjectId,
      selectProject,
      createIntent,
      openCreate,
      closeCreate,
      toast,
      clearToast,
      setFilters,
      resetFilters,
      addColumn,
      renameColumn,
      deleteColumn,
      moveColumn,
      addCard,
      addMeeting,
      createCard,
      submitToDepartment,
      updateCard,
      deleteCard,
      moveCard,
      addAssignee,
      removeAssignee,
      addSubtask,
      addChecklist,
      reorderChecklist,
      updateSubtask,
      deleteSubtask,
      uploadAttachment,
      deleteAttachment,
      addProject,
      updateProject,
      deleteProject,
      createTag,
      updateTag,
      createCustomField,
      updateCustomField,
      discardUnusedTag,
      discardUnusedCustomField,
    ],
  );

  return <BoardContext.Provider value={value}>{children}</BoardContext.Provider>;
}

export function useBoard() {
  const ctx = useContext(BoardContext);
  if (!ctx) throw new Error("useBoard must be used within BoardProvider");
  return ctx;
}
