"use client";

import { useMemo, useState } from "react";
import { DndContext } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import type { Assignee, CardData } from "@/lib/tasks/types";
import {
  cn,
  columnKind,
  initials,
  isMeetingsColumnTitle,
  meetingLocalDate,
  sortCardsByPriority,
  toIsoDate,
} from "@/lib/tasks/utils";
import { useBoard } from "./BoardProvider";
import { Card } from "./Card";

type PlanEntry = {
  card: CardData;
  columnTitle: string;
};

type PlanColumn = {
  user: Assignee | null;
  entries: PlanEntry[];
};

type LoadMetric = "total" | "doing" | "review" | "overdue" | "noDue";
type LoadCounts = Record<LoadMetric, number> & { nextDue: string | null };

function MetricGlyph({ metric }: { metric: LoadMetric | "nextDue" }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false">
      {metric === "total" ? <><circle cx="12" cy="12" r="8.5" {...common} /><path d="M8.5 12h7M12 8.5v7" {...common} /></> : null}
      {metric === "doing" ? <><circle cx="12" cy="12" r="8.5" {...common} /><path d="m10 8.5 5.5 3.5-5.5 3.5z" {...common} /></> : null}
      {metric === "review" ? <><path d="M2.8 12s3.2-6 9.2-6 9.2 6 9.2 6-3.2 6-9.2 6-9.2-6-9.2-6Z" {...common} /><circle cx="12" cy="12" r="2.5" {...common} /></> : null}
      {metric === "overdue" ? <><path d="M12 3.5 21 20H3z" {...common} /><path d="M12 9v4.5M12 17h.01" {...common} /></> : null}
      {metric === "noDue" ? <><rect x="4" y="5.5" width="16" height="14" rx="2" {...common} /><path d="M8 3.5v4M16 3.5v4M4 10h16M7 16l10-8" {...common} /></> : null}
      {metric === "nextDue" ? <><rect x="3.5" y="5.5" width="17" height="15" rx="2" {...common} /><path d="M8 3.5v4M16 3.5v4M3.5 10h17" {...common} /><circle cx="15.5" cy="15.5" r="3.5" {...common} /><path d="M15.5 13.5v2.2l1.4.8" {...common} /></> : null}
    </svg>
  );
}

const metricDefinitions: {
  key: LoadMetric;
  label: string;
  tone: string;
}[] = [
  { key: "total", label: "Открытые задачи", tone: "total" },
  { key: "doing", label: "В работе", tone: "doing" },
  { key: "review", label: "На проверке", tone: "review" },
  { key: "overdue", label: "Просрочено", tone: "overdue" },
  { key: "noDue", label: "Без срока", tone: "no-due" },
];

export function PlanView() {
  const { board, matchesFilters, openCreate } = useBoard();
  const [loadFilter, setLoadFilter] = useState<{ assigneeId: string; metric: LoadMetric } | null>(null);

  const { columns, loadByAssignee } = useMemo(() => {
    const today = toIsoDate(new Date());
    const counts = new Map<string, LoadCounts>();
    const entries = new Map<string, PlanEntry[]>();

    function add(assigneeId: string, card: CardData, columnTitle: string) {
      const entry = { card, columnTitle };
      entries.set(assigneeId, [...(entries.get(assigneeId) ?? []), entry]);
      if (card.kind === "meeting") return;

      const kind = columnKind(columnTitle);
      const current = counts.get(assigneeId) ?? {
        total: 0,
        doing: 0,
        review: 0,
        overdue: 0,
        noDue: 0,
        nextDue: null,
      };
      current.total++;
      if (kind === "doing") current.doing++;
      if (kind === "review") current.review++;
      if (card.dueDate && card.dueDate < today) current.overdue++;
      if (!card.dueDate) current.noDue++;
      if (card.dueDate && card.dueDate >= today && (!current.nextDue || card.dueDate < current.nextDue)) {
        current.nextDue = card.dueDate;
      }
      counts.set(assigneeId, current);
    }

    for (const column of board.columns) {
      const isMeetingColumn = isMeetingsColumnTitle(column.title);
      for (const card of column.cards) {
        if (!matchesFilters(card)) continue;

        const isMeeting = card.kind === "meeting" || isMeetingColumn;
        if (isMeeting) {
          if (card.meetingStatus && card.meetingStatus !== "scheduled") continue;
          const date = meetingLocalDate(card);
          if (date && date < today) continue;
        } else if (columnKind(column.title) === "done") {
          continue;
        }

        if (card.assignees.length === 0) add("__none__", card, column.title);
        else for (const assignee of card.assignees) add(assignee.id, card, column.title);
      }
    }

    function sortEntries(rows: PlanEntry[]) {
      const tasks = sortCardsByPriority(rows.filter((row) => row.card.kind !== "meeting").map((row) => row.card));
      const priority = new Map(tasks.map((card, index) => [card.id, index]));
      return [...rows].sort((a, b) => {
        const dateA = a.card.kind === "meeting" ? meetingLocalDate(a.card) : a.card.dueDate;
        const dateB = b.card.kind === "meeting" ? meetingLocalDate(b.card) : b.card.dueDate;
        if (dateA !== dateB) {
          if (!dateA) return 1;
          if (!dateB) return -1;
          return dateA.localeCompare(dateB);
        }
        const timeA = a.card.startsAt ?? a.card.startTime ?? "";
        const timeB = b.card.startsAt ?? b.card.startTime ?? "";
        if (timeA !== timeB) return timeA.localeCompare(timeB);
        return (priority.get(a.card.id) ?? 9999) - (priority.get(b.card.id) ?? 9999)
          || a.card.title.localeCompare(b.card.title, "ru");
      });
    }

    const columns: PlanColumn[] = [];
    for (const user of board.users) {
      const rows = entries.get(user.id);
      if (rows?.length) columns.push({ user, entries: sortEntries(rows) });
    }
    const unassigned = entries.get("__none__");
    if (unassigned?.length) columns.push({ user: null, entries: sortEntries(unassigned) });

    return { columns, loadByAssignee: counts };
  }, [board.columns, board.users, matchesFilters]);

  return (
    <div className="board-plan board-plan--people">
      <div className="board-plan__main">
        <div className="board-plan__actions">
          <button
            type="button"
            className="btn-ghost"
            onClick={() => openCreate({ kind: "meeting", dueDate: toIsoDate(new Date()) })}
          >
            Новая встреча
          </button>
        </div>
        {columns.length === 0 ? (
          <p className="empty-hint board-plan__empty-all">Нет задач и встреч по выбранным фильтрам</p>
        ) : (
            <div className="board-plan__scroll board-scroll">
            {columns.map((column) => {
              const assigneeId = column.user?.id ?? "__none__";
              const title = column.user?.name ?? "Без исполнителя";
              const load = loadByAssignee.get(assigneeId) ?? {
                total: 0,
                doing: 0,
                review: 0,
                overdue: 0,
                noDue: 0,
                nextDue: null,
              };
              const visibleEntries = loadFilter?.assigneeId === assigneeId
                ? column.entries.filter(({ card, columnTitle }) => {
                    if (card.kind === "meeting") return false;
                    const status = columnKind(columnTitle);
                    if (loadFilter.metric === "doing") return status === "doing";
                    if (loadFilter.metric === "review") return status === "review";
                    if (loadFilter.metric === "overdue") return !!card.dueDate && card.dueDate < toIsoDate(new Date());
                    if (loadFilter.metric === "noDue") return !card.dueDate;
                    return true;
                  })
                : column.entries;

              return (
                <div key={assigneeId} className="board-col-wrap board-plan__col-wrap">
                  <section className="board-column board-plan__column" aria-labelledby={`plan-col-${assigneeId}`}>
                    <div className="board-column__inner">
                      <header className="board-column__head board-plan__col-head board-plan__load-head">
                        {column.user ? (
                          <span className="board-avatar" style={{ background: column.user.avatarColor }} aria-hidden>
                            {initials(column.user.name)}
                          </span>
                        ) : (
                          <span className="board-avatar board-avatar--empty" aria-hidden>—</span>
                        )}
                        <h2 id={`plan-col-${assigneeId}`} className="board-column__title">{title}</h2>
                        <div className="board-plan__load-stats" aria-label={`Загрузка: ${title}`}>
                          {metricDefinitions.map(({ key, label, tone }) => (
                            <button
                              key={key}
                              type="button"
                              className={cn(
                                "board-plan__metric",
                                `is-${tone}`,
                                loadFilter?.assigneeId === assigneeId && loadFilter.metric === key && "is-active",
                              )}
                              title={`${label}: ${load[key]}`}
                              aria-label={`${title}, ${label}: ${load[key]}`}
                              aria-pressed={loadFilter?.assigneeId === assigneeId && loadFilter.metric === key}
                              onClick={() => setLoadFilter((current) => current?.assigneeId === assigneeId && current.metric === key ? null : { assigneeId, metric: key })}
                            >
                              <span className="board-plan__metric-icon"><MetricGlyph metric={key} /></span>
                              <span>{load[key]}</span>
                            </button>
                          ))}
                          <span className="board-plan__next-due" title="Ближайший срок">
                            <MetricGlyph metric="nextDue" />
                            {load.nextDue ? load.nextDue.split("-").reverse().slice(0, 2).join(".") : "—"}
                          </span>
                        </div>
                      </header>

                      <DndContext sensors={[]}>
                        <SortableContext items={visibleEntries.map(({ card }) => card.id)} strategy={verticalListSortingStrategy}>
                          <div className="board-column__cards board-plan__cards">
                            <div className="board-column__stack">
                              {visibleEntries.length ? visibleEntries.map(({ card }) => (
                                <Card key={card.id} card={card} staticView />
                              )) : (
                                <p className="board-muted">Нет задач по этому показателю</p>
                              )}
                            </div>
                          </div>
                        </SortableContext>
                      </DndContext>
                    </div>
                  </section>
                </div>
              );
            })}
            </div>
        )}
        {loadFilter ? (
          <button type="button" className="btn-ghost board-plan__clear-filter" onClick={() => setLoadFilter(null)}>
            Показать все задачи
          </button>
        ) : null}
      </div>
    </div>
  );
}
