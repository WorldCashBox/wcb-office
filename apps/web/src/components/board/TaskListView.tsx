"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { CardData, ColumnData, ProjectData } from "@/lib/tasks/types";
import { PRIORITIES } from "@/lib/tasks/types";
import { columnKind, dueState, formatDueDate, formatMeetingRangeForCard, getCardProjectIds, meetingLocalDate, toIsoDate } from "@/lib/tasks/utils";
import { useBoard } from "./BoardProvider";
import { SCOPE_LABELS } from "./TasksNavigation";
import styles from "./TaskWorkspace.module.css";

const groupLabels = {
  none: "Без группировки",
  status: "Статус",
  assignee: "Ответственный",
  project: "Проект",
  priority: "Приоритет",
  date: "Дата",
};
const sortLabels = { priority: "По приоритету", date: "По дате", title: "По названию" };
type GroupBy = keyof typeof groupLabels;
type SortBy = keyof typeof sortLabels;
type ListSettings = { group: GroupBy; sort: SortBy };
type Row = { card: CardData; column: ColumnData; date: string | null };
type Group = { id: string; title: string; rows: Row[] };

const defaults: ListSettings = { group: "status", sort: "priority" };

function readSettings(key: string): ListSettings {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    return {
      group: Object.hasOwn(groupLabels, value?.group) ? value.group : defaults.group,
      sort: Object.hasOwn(sortLabels, value?.sort) ? value.sort : defaults.sort,
    };
  } catch {
    return defaults;
  }
}

function groupRows(rows: Row[], group: GroupBy, projects: Map<string, ProjectData>): Group[] {
  if (group === "none") return [{ id: "all", title: "", rows }];

  const groups = new Map<string, Group>();
  function insert(id: string, title: string, row: Row) {
    const current = groups.get(id);
    if (current) current.rows.push(row);
    else groups.set(id, { id, title, rows: [row] });
  }

  for (const row of rows) {
    const { card, column, date } = row;
    switch (group) {
      case "status":
        insert(column.id, column.title, row);
        break;
      case "assignee":
        if (!card.assignees.length) insert("", "Без ответственного", row);
        for (const assignee of card.assignees) insert(assignee.id, assignee.name, row);
        break;
      case "project": {
        const ids = getCardProjectIds(card).filter((id) => projects.has(id));
        if (!ids.length) insert("", "Без проекта", row);
        for (const id of new Set(ids)) insert(id, projects.get(id)!.title, row);
        break;
      }
      case "priority":
        if (card.kind === "meeting") insert("", "Встречи", row);
        else insert(String(card.priority), PRIORITIES[card.priority].label, row);
        break;
      case "date":
        insert(date ?? "", formatDueDate(date) ?? "Без даты", row);
        break;
    }
  }
  const result = [...groups.values()];
  if (group === "status") return result.sort((a, b) => a.rows[0]!.column.order - b.rows[0]!.column.order);
  if (group === "priority") return result.sort((a, b) => Number(b.id) - Number(a.id));
  if (group === "date") return result.sort((a, b) => (a.id || "9999").localeCompare(b.id || "9999"));
  return result.sort((a, b) => a.title.localeCompare(b.title, "ru"));
}

export function TaskListView() {
  const { listPreferencesKey } = useBoard();
  return <ScopedTaskList key={listPreferencesKey} storageKey={`office.tasks.list.${listPreferencesKey}`} />;
}

function ScopedTaskList({ storageKey }: { storageKey: string }) {
  const {
    board, filters, taskScope, matchesFilters, selectedCardId, selectCard, selectProject,
    addCard, addAssignee, boardColumns, myBoardUserId,
  } = useBoard();
  const [settings, setSettings] = useState(() => readSettings(storageKey));
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      if (scrollRef.current) scrollRef.current.scrollTop = Number(sessionStorage.getItem(storageKey) ?? 0);
    } catch { /* Storage may be unavailable. */ }
  }, [storageKey]);

  const projects = useMemo(() => new Map(board.projects.map((project) => [project.id, project])), [board.projects]);
  const project = filters.projectId ? projects.get(filters.projectId) : undefined;
  const captureColumn = boardColumns.find((column) => /^(новое|backlog)$/i.test(column.title.trim())) ?? boardColumns[0];
  const rows = useMemo(() => {
    const unique = new Map<string, Row>();
    for (const column of board.columns) {
      for (const card of column.cards) {
        if (!matchesFilters(card) || unique.has(card.id)) continue;
        unique.set(card.id, { card, column, date: card.kind === "meeting" ? meetingLocalDate(card) : card.dueDate });
      }
    }
    return [...unique.values()].sort((a, b) => {
      const compareTitle = () => a.card.title.localeCompare(b.card.title, "ru");
      if (settings.sort === "title") return compareTitle();
      const byDate = (a.date ?? "9999").localeCompare(b.date ?? "9999");
      if (settings.sort === "date") return byDate || compareTitle();
      return b.card.priority - a.card.priority || byDate || compareTitle();
    });
  }, [board.columns, matchesFilters, settings.sort]);
  const groups = useMemo(() => groupRows(rows, settings.group, projects), [rows, settings.group, projects]);

  function changeSettings(next: ListSettings) {
    setSettings(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Storage may be unavailable. */ }
  }

  async function quickCapture(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating || !title.trim() || !captureColumn) return;
    setCreating(true);
    setCreateError("");
    try {
      const assigneeId = taskScope === "mine" ? myBoardUserId : filters.assigneeId;
      const id = await addCard(
        captureColumn.id,
        title.trim(),
        project ? [project.id] : undefined,
        taskScope === "today" ? toIsoDate(new Date()) : undefined,
      );
      setTitle("");
      if (assigneeId && !(await addAssignee(id, assigneeId).catch(() => false))) {
        setCreateError("Задача создана. Ответственного можно выбрать в карточке.");
      }
      selectCard(id);
    } catch {
      setCreateError("Не удалось создать задачу. Попробуй ещё раз.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <section className={styles.list} aria-label="Список задач">
      <header className={styles.listHeader}>
        <div className={styles.listName}>
          <h2>{project?.title ?? (filters.projectId === "__none__" ? "Без проекта" : SCOPE_LABELS[taskScope])}</h2>
          <span aria-label={`Задач: ${rows.length}`}>{rows.length}</span>
          {project ? <button type="button" className="btn-ghost" onClick={() => selectProject(project.id)}>О проекте</button> : null}
        </div>
        {project?.description ? <p className={styles.projectDescription}>{project.description}</p> : null}
        <div className={styles.listOptions}>
          <label>
            Группировка
            <select value={settings.group} onChange={(event) => changeSettings({ ...settings, group: event.target.value as GroupBy })}>
              {Object.entries(groupLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label>
            Сортировка
            <select value={settings.sort} onChange={(event) => changeSettings({ ...settings, sort: event.target.value as SortBy })}>
              {Object.entries(sortLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        </div>
      </header>
      <div
        className={styles.listScroll}
        ref={scrollRef}
        onScroll={(event) => {
          try { sessionStorage.setItem(storageKey, String(event.currentTarget.scrollTop)); } catch { /* Storage may be unavailable. */ }
        }}
      >
        {!rows.length ? <p className={styles.empty}>Задач по текущим условиям нет.</p> : null}
        {groups.map((group) => (
          <div className={styles.listGroup} key={group.id}>
            {group.title ? <h3>{group.title} <span>{group.rows.length}</span></h3> : null}
            <ul>
              {group.rows.map(({ card, column, date }) => {
                const isMeeting = card.kind === "meeting";
                const time = isMeeting ? formatMeetingRangeForCard(card) : null;
                const due = !isMeeting && columnKind(card.foreign?.statusTitle ?? column.title) !== "done" && dueState(date) === "overdue";
                return (
                  <li key={card.id}>
                    <button
                      type="button"
                      className={styles.taskRow}
                      aria-current={selectedCardId === card.id ? "true" : undefined}
                      onClick={() => selectCard(card.id)}
                    >
                      <span className={styles.taskTitle}>{card.title}</span>
                      <span className={styles.taskMeta}>
                        {isMeeting || settings.group !== "status" || (card.foreign?.statusTitle && card.foreign.statusTitle !== column.title)
                          ? <span>{isMeeting ? "Встреча" : (card.foreign?.statusTitle ?? column.title)}</span> : null}
                        {card.assignees.length ? <span>{card.assignees.map((person) => person.name).join(", ")}</span> : !isMeeting && <span>Без исполнителя</span>}
                        {date ? (
                          <span className={due ? styles.overdue : undefined}>
                            {due ? "Просрочено " : ""}{formatDueDate(date)}{time ? ` ${time}` : ""}
                          </span>
                        ) : !isMeeting && <span>Без срока</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      {board.scope !== "all" && captureColumn && taskScope !== "upcoming" ? (
        <form className={styles.capture} onSubmit={quickCapture}>
          <input
            className="input"
            aria-label="Название новой задачи"
            placeholder="Название новой задачи"
            maxLength={200}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            disabled={creating}
            required
          />
          <button className="btn btn-primary" type="submit" disabled={creating || !title.trim()}>
            {creating ? "Добавляем…" : "Добавить"}
          </button>
          {createError ? <p role="alert">{createError}</p> : null}
        </form>
      ) : null}
    </section>
  );
}
