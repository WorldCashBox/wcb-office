"use client";

import { useMemo, useState } from "react";
import type { Assignee, CardData } from "@/lib/kanban/types";
import {
  PLAN_STAGE_LABEL,
  PLAN_STAGE_ORDER,
  cn,
  initials,
  isBackgroundTask,
  planStage,
  sortCardsByPriority,
  type PlanHorizon,
  type PlanStage,
} from "@/lib/kanban/utils";
import { useBoard } from "./BoardProvider";
import { PlanTaskRow } from "./PlanTaskRow";

type PlanRow = CardData & {
  columnTitle: string;
  stage: PlanStage;
};

type BackgroundRow = CardData & {
  columnTitle: string;
};

type PlanColumn = {
  user: Assignee | null;
  rows: PlanRow[];
  stages: { stage: PlanStage; rows: PlanRow[] }[];
};

type BackgroundGroup = {
  user: Assignee | null;
  rows: BackgroundRow[];
};

export function PlanView() {
  const { board, matchesFilters, selectCard, selectedCardId } = useBoard();
  const [horizon, setHorizon] = useState<PlanHorizon>("today");

  const projectById = useMemo(
    () => new Map(board.projects.map((p) => [p.id, p])),
    [board.projects],
  );

  const { columns, total } = useMemo(() => {
    const all: PlanRow[] = [];

    for (const col of board.columns) {
      for (const card of col.cards) {
        if (!matchesFilters(card)) continue;
        const stage = planStage(col.title, card.dueDate, horizon);
        if (!stage) continue;
        all.push({ ...card, columnTitle: col.title, stage });
      }
    }

    const sorted = sortCardsByPriority(all);

    function buildColumn(user: Assignee | null, rows: PlanRow[]): PlanColumn {
      const stages = PLAN_STAGE_ORDER.map((stage) => ({
        stage,
        rows: rows.filter((r) => r.stage === stage),
      })).filter((g) => g.rows.length > 0);
      return { user, rows, stages };
    }

    const next: PlanColumn[] = [];
    for (const user of board.users) {
      const rows = sorted.filter((row) => row.assignees.some((a) => a.id === user.id));
      if (rows.length === 0) continue;
      next.push(buildColumn(user, rows));
    }
    const unassigned = sorted.filter((row) => row.assignees.length === 0);
    if (unassigned.length > 0) {
      next.push(buildColumn(null, unassigned));
    }

    return { columns: next, total: sorted.length };
  }, [board.columns, board.users, horizon, matchesFilters]);

  const backgroundGroups = useMemo(() => {
    const all: BackgroundRow[] = [];
    for (const col of board.columns) {
      for (const card of col.cards) {
        if (!matchesFilters(card)) continue;
        if (!isBackgroundTask(col.title, card.dueDate, horizon)) continue;
        all.push({ ...card, columnTitle: col.title });
      }
    }
    const sorted = sortCardsByPriority(all);
    const groups: BackgroundGroup[] = [];
    for (const user of board.users) {
      const rows = sorted.filter((row) => row.assignees.some((a) => a.id === user.id));
      if (rows.length === 0) continue;
      groups.push({ user, rows });
    }
    const unassigned = sorted.filter((row) => row.assignees.length === 0);
    if (unassigned.length > 0) {
      groups.push({ user: null, rows: unassigned });
    }
    return { groups, total: sorted.length };
  }, [board.columns, board.users, horizon, matchesFilters]);

  return (
    <div className="board-plan">
      <div className="board-plan__horizon" role="group" aria-label="Горизонт плана">
        <button
          type="button"
          className={cn("board-chip-btn", horizon === "today" && "is-active")}
          aria-pressed={horizon === "today"}
          onClick={() => setHorizon("today")}
        >
          Сегодня
        </button>
        <button
          type="button"
          className={cn("board-chip-btn", horizon === "week" && "is-active")}
          aria-pressed={horizon === "week"}
          onClick={() => setHorizon("week")}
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
        </span>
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
              const title = col.user?.name ?? "Без ответственного";
              return (
                <div key={key} className="board-col-wrap board-plan__col-wrap">
                  <section
                    className="board-column board-plan__column"
                    aria-labelledby={`plan-col-${key}`}
                  >
                    <div className="board-column__inner">
                      <header className="board-column__head board-plan__col-head">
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
                        <span className="board-column__count">{col.rows.length}</span>
                      </header>

                      <div className="board-column__cards board-plan__cards">
                        {col.stages.map(({ stage, rows }) => (
                          <div key={stage} className="board-plan__stage">
                            <h3 className="board-plan__stage-label">
                              {PLAN_STAGE_LABEL[stage]}
                            </h3>
                            <ul className="board-plan__list">
                              {rows.map((row) => (
                                <li key={`${key}-${row.id}`}>
                                  <PlanTaskRow
                                    row={row}
                                    projectById={projectById}
                                    selected={selectedCardId === row.id}
                                    onSelect={selectCard}
                                  />
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>
                    </div>
                  </section>
                </div>
              );
            })}
          </div>
        )}

        {backgroundGroups.groups.length > 0 ? (
          <section className="board-plan__background" aria-labelledby="plan-background-heading">
            <h2 id="plan-background-heading" className="board-plan__background-title">
              На фоне
              <span className="muted"> {backgroundGroups.total}</span>
            </h2>
            <div className="board-plan__background-body">
              {backgroundGroups.groups.map(({ user, rows }) => {
                const key = user?.id ?? "__none__";
                const title = user?.name ?? "Без ответственного";
                return (
                  <div key={key} className="board-plan__bg-group">
                    <header className="board-plan__bg-head">
                      {user ? (
                        <span
                          className="board-avatar board-avatar--sm"
                          style={{ background: user.avatarColor }}
                          aria-hidden
                        >
                          {initials(user.name)}
                        </span>
                      ) : (
                        <span className="board-avatar board-avatar--sm board-avatar--empty" aria-hidden>
                          —
                        </span>
                      )}
                      <span className="board-plan__bg-name">{title}</span>
                      <span className="muted board-plan__bg-count">{rows.length}</span>
                    </header>
                    <ul className="board-plan__list board-plan__list--compact">
                      {rows.map((row) => (
                        <li key={`bg-${key}-${row.id}`}>
                          <PlanTaskRow
                            row={row}
                            projectById={projectById}
                            selected={selectedCardId === row.id}
                            compact
                            showColumnTitle
                            onSelect={selectCard}
                          />
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
