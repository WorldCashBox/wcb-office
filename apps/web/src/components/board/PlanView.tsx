"use client";

import { useMemo, useState, type CSSProperties } from "react";
import type { Assignee, CardData } from "@/lib/tasks/types";
import {
  cn,
  formatMeetingRangeForCard,
  initials,
  isBackgroundTask,
  isMeetingInPlan,
  planStage,
  sortCardsByPriority,
  sortMeetingsByTime,
  toIsoDate,
  type PlanHorizon,
  columnKind,
  isMeetingsColumnTitle,
} from "@/lib/tasks/utils";
import { useBoard } from "./BoardProvider";
import { PlanTaskRow } from "./PlanTaskRow";

type PlanRow = CardData & {
  columnTitle: string;
};

type BackgroundRow = CardData & {
  columnTitle: string;
};

type MeetingRow = CardData & {
  columnTitle: string;
};

type PlanColumn = {
  user: Assignee | null;
  rows: PlanRow[];
};

type LoadMetric = "total" | "doing" | "review" | "overdue" | "noDue";
type AssigneeLoad = Record<LoadMetric, number> & { nextDue: string | null; tasks: PlanRow[] };

export function PlanView() {
  const { board, matchesFilters, selectCard, selectedCardId, openCreate } = useBoard();
  const [horizon, setHorizon] = useState<PlanHorizon>("today");
  const [loadFilter, setLoadFilter] = useState<{ assigneeId: string; metric: LoadMetric } | null>(null);

  const projectById = useMemo(
    () => new Map(board.projects.map((p) => [p.id, p])),
    [board.projects],
  );
  const customFieldById = useMemo(
    () => new Map(board.customFields.map((field) => [field.id, field])),
    [board.customFields],
  );

  const loadByAssignee = useMemo(() => {
    const today = toIsoDate(new Date());
    const rows = board.columns.flatMap((column) => {
      if (isMeetingsColumnTitle(column.title)) return [];
      return column.cards
        .filter((card) => card.kind !== "meeting" && columnKind(column.title) !== "done")
        .map((card) => ({ card, columnTitle: column.title, kind: columnKind(column.title) }));
    });
    const result = new Map<string, AssigneeLoad>();
    const add = (key: string, card: CardData, columnTitle: string, kind: ReturnType<typeof columnKind>) => {
      const counts = result.get(key) ?? { total: 0, doing: 0, review: 0, overdue: 0, noDue: 0, nextDue: null, tasks: [] };
      counts.total++;
      if (kind === "doing") counts.doing++;
      if (kind === "review") counts.review++;
      if (card.dueDate && card.dueDate < today) counts.overdue++;
      if (!card.dueDate) counts.noDue++;
      if (card.dueDate && card.dueDate >= today && (!counts.nextDue || card.dueDate < counts.nextDue)) {
        counts.nextDue = card.dueDate;
      }
      counts.tasks.push({ ...card, columnTitle });
      result.set(key, counts);
    };
    for (const { card, columnTitle, kind } of rows) {
      if (!matchesFilters(card)) continue;
      if (card.assignees.length === 0) add("__none__", card, columnTitle, kind);
      else for (const assignee of card.assignees) add(assignee.id, card, columnTitle, kind);
    }
    return result;
  }, [board.columns, matchesFilters]);

  const { columns, total } = useMemo(() => {
    const all: PlanRow[] = [];

    for (const col of board.columns) {
      for (const card of col.cards) {
        if (!matchesFilters(card)) continue;
        const stage = planStage(col.title, card.dueDate, horizon, undefined, card.kind);
        if (!stage) continue;
        all.push({ ...card, columnTitle: col.title });
      }
    }

    const sorted = sortCardsByPriority(all);

    function buildColumn(user: Assignee | null, rows: PlanRow[]): PlanColumn {
      return { user, rows };
    }

    const next: PlanColumn[] = [];
    for (const user of board.users) {
      const rows = sorted.filter((row) => row.assignees.some((a) => a.id === user.id));
      if (rows.length === 0 && !loadByAssignee.get(user.id)?.total) continue;
      next.push(buildColumn(user, rows));
    }
    const unassigned = sorted.filter((row) => row.assignees.length === 0);
    if (unassigned.length > 0 || loadByAssignee.get("__none__")?.total) {
      next.push(buildColumn(null, unassigned));
    }

    return { columns: next, total: sorted.length };
  }, [board.columns, board.users, horizon, matchesFilters, loadByAssignee]);

  const meetingRows = useMemo(() => {
    const all: MeetingRow[] = [];
    for (const col of board.columns) {
      for (const card of col.cards) {
        if (!matchesFilters(card)) continue;
        if (!isMeetingInPlan(card, horizon)) continue;
        all.push({ ...card, columnTitle: col.title });
      }
    }
    return sortMeetingsByTime(all);
  }, [board.columns, horizon, matchesFilters]);

  const backgroundRows = useMemo(() => {
    const all: BackgroundRow[] = [];
    for (const col of board.columns) {
      for (const card of col.cards) {
        if (!matchesFilters(card)) continue;
        if (!isBackgroundTask(col.title, card.dueDate, horizon, undefined, card.kind)) continue;
        all.push({ ...card, columnTitle: col.title });
      }
    }
    return sortCardsByPriority(all);
  }, [board.columns, horizon, matchesFilters]);

  return (
    <div className="board-plan">
      <div className="board-plan__horizon" role="group" aria-label="Горизонт плана">
        <button
          type="button"
          className={cn("board-chip-btn", horizon === "today" && "is-active")}
          aria-pressed={horizon === "today"}
          onClick={() => { setHorizon("today"); setLoadFilter(null); }}
        >
          Сегодня
        </button>
        <button
          type="button"
          className={cn("board-chip-btn", horizon === "week" && "is-active")}
          aria-pressed={horizon === "week"}
          onClick={() => { setHorizon("week"); setLoadFilter(null); }}
        >
          Неделя
        </button>
        <span className="muted board-plan__count">
          {total === 0
            ? horizon === "today"
              ? "Нет задач на сегодня"
              : "Нет задач на эту неделю"
            : horizon === "today"
              ? `${total} на сегодня`
              : `${total} на неделю`}
          {meetingRows.length > 0 ? `, ${meetingRows.length} встреч` : ""}
        </span>
        {loadFilter ? (
          <button type="button" className="btn-ghost" onClick={() => setLoadFilter(null)}>
            Показать задачи на срок
          </button>
        ) : null}
      </div>

      <div className="board-plan__main">
        {columns.length === 0 ? (
          <p className="empty-hint board-plan__empty-all">
            {horizon === "today"
              ? "Поставьте срок «сегодня» у задач, которые планируете закрыть"
              : "Поставьте срок на эту неделю у задач плана"}
          </p>
        ) : (
          <div className="board-plan__scroll board-scroll">
            {columns.map((col) => {
              const key = col.user?.id ?? "__none__";
              const title = col.user?.name ?? "Без исполнителя";
              const load = loadByAssignee.get(key) ?? { total: 0, doing: 0, review: 0, overdue: 0, noDue: 0, nextDue: null, tasks: [] };
              const metricLabels: [LoadMetric, string][] = [["total", "Задач"], ["doing", "В работе"], ["review", "На проверке"], ["overdue", "Просрочено"], ["noDue", "Без срока"]];
              const visibleRows = loadFilter?.assigneeId === key
                ? load.tasks.filter((row) => {
                    const kind = columnKind(row.columnTitle);
                    if (loadFilter.metric === "doing") return kind === "doing";
                    if (loadFilter.metric === "review") return kind === "review";
                    if (loadFilter.metric === "overdue") return !!row.dueDate && row.dueDate < toIsoDate(new Date());
                    if (loadFilter.metric === "noDue") return !row.dueDate;
                    return true;
                  })
                : col.rows;
              return (
                <div key={key} className="board-col-wrap board-plan__col-wrap">
                  <section
                    className="board-column board-plan__column"
                    aria-labelledby={`plan-col-${key}`}
                  >
                    <div className="board-column__inner">
                      <header className="board-column__head board-plan__col-head board-plan__load-head">
                        {col.user ? (
                          <span
                            className="board-avatar"
                            style={{ background: col.user.avatarColor }}
                            aria-hidden
                          >
                            {initials(col.user.name)}
                          </span>
                        ) : (
                          <span className="board-avatar board-avatar--empty" aria-hidden>
                            —
                          </span>
                        )}
                        <h2 id={`plan-col-${key}`} className="board-column__title">
                          {title}
                        </h2>
                        <span className="board-column__count" title="Всего открытых задач">{load.total}</span>
                        <span className="board-plan__load-stats" aria-label="Сводка задач">
                          {metricLabels.map(([metric, label]) => (
                            <button
                              key={metric}
                              type="button"
                              className={cn("board-plan__load-filter", metric === "overdue" && load.overdue > 0 && "is-overdue")}
                              aria-pressed={loadFilter?.assigneeId === key && loadFilter.metric === metric}
                              onClick={() => setLoadFilter((current) => current?.assigneeId === key && current.metric === metric ? null : { assigneeId: key, metric })}
                            >
                              {label} <strong>{load[metric]}</strong>
                            </button>
                          ))}
                          <span title="Ближайший срок">
                            {load.nextDue
                              ? `Ближайший срок ${load.nextDue.split("-").reverse().slice(0, 2).join(".")}`
                              : "Нет ближайших сроков"}
                          </span>
                        </span>
                      </header>

                      <div className="board-column__cards board-plan__cards">
                        <ul className="board-plan__list board-plan__list--flat">
                          {visibleRows.length ? visibleRows.map((row) => (
                            <li key={`${key}-${row.id}`}>
                              <PlanTaskRow
                                row={row}
                                projectById={projectById}
                                customFieldById={customFieldById}
                                selected={selectedCardId === row.id}
                                showColumnTitle
                                onSelect={selectCard}
                              />
                            </li>
                          )) : (
                            <li className="board-muted">Нет задач по этому показателю</li>
                          )}
                        </ul>
                      </div>
                    </div>
                  </section>
                </div>
              );
            })}
          </div>
        )}

        {backgroundRows.length > 0 ? (
          <details className="board-plan__background">
            <summary className="board-plan__background-summary">
              <span>
                На фоне
                <span className="muted"> {backgroundRows.length}</span>
              </span>
            </summary>
            <ul className="board-plan__list board-plan__list--compact board-plan__background-list">
              {backgroundRows.map((row) => (
                <li key={`bg-${row.id}`}>
                  <PlanTaskRow
                    row={row}
                    projectById={projectById}
                    customFieldById={customFieldById}
                    selected={selectedCardId === row.id}
                    compact
                    showAssignee
                    showColumnTitle
                    onSelect={selectCard}
                  />
                </li>
              ))}
            </ul>
          </details>
        ) : null}

        <details className="board-plan__meetings">
          <summary className="board-plan__meetings-summary">
            Встречи <span className="muted">{meetingRows.length}</span>
          </summary>
          <button
            type="button"
            className="board-toolbar__icon-btn"
            aria-label="Новая встреча"
            title="Новая встреча"
            onClick={() => openCreate({ kind: "meeting", dueDate: horizon === "today" ? toIsoDate(new Date()) : null })}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
            </svg>
          </button>
          {meetingRows.length === 0 ? (
            <p className="empty-hint">Нет встреч на выбранный срок</p>
          ) : (
          <ul className="board-plan__list">
            {meetingRows.map((row) => (
              <li key={`mtg-${row.id}`}>
                <button
                  type="button"
                  className={cn(
                    "board-plan__row board-plan__row--meeting",
                    selectedCardId === row.id && "is-selected",
                  )}
                  onClick={() => selectCard(row.id)}
                >
                  <span className="board-plan__row-title">
                    <span className="board-plan__meeting-time">
                      {formatMeetingRangeForCard(row) ?? "—"}
                    </span>{" "}
                    {row.title}
                  </span>
                  <span className="board-plan__row-meta">
                    {row.assignees[0] ? (
                      <span className="board-plan__row-assignee" title={row.assignees[0].name}>
                        <span
                          className="board-avatar board-avatar--sm"
                          style={{ background: row.assignees[0].avatarColor }}
                          aria-hidden
                        >
                          {initials(row.assignees[0].name)}
                        </span>
                        <span>{row.assignees[0].name}</span>
                      </span>
                    ) : (
                      <span className="board-muted">Без участника</span>
                    )}
                    {row.tags.map((tag) => (
                      <span
                        key={tag.id}
                        className="board-chip board-metadata-chip"
                        style={{ "--tag-color": tag.color } as CSSProperties}
                      >
                        {tag.name}
                      </span>
                    ))}
                    {Object.entries(row.customFieldValues)
                      .filter(([, value]) => value !== "")
                      .slice(0, 2)
                      .map(([fieldId, value]) => {
                        const field = customFieldById.get(fieldId);
                        if (!field) return null;
                        return (
                          <span key={fieldId} className="board-chip board-metadata-value">
                            <span>{field.name}:</span> {value}
                          </span>
                        );
                      })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        </details>
      </div>
    </div>
  );
}
