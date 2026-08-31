"use client";

import { useMemo, useState } from "react";
import type { Assignee, CardData } from "@/lib/kanban/types";
import { PRIORITIES } from "@/lib/kanban/types";
import {
  PLAN_STAGE_LABEL,
  PLAN_STAGE_ORDER,
  cn,
  dueState,
  formatDueDate,
  getCardProjectIds,
  initials,
  planStage,
  sortCardsByPriority,
  type PlanHorizon,
  type PlanStage,
} from "@/lib/kanban/utils";
import { useBoard } from "./BoardProvider";

type PlanRow = CardData & {
  columnTitle: string;
  stage: PlanStage;
};

type PlanColumn = {
  user: Assignee | null;
  rows: PlanRow[];
  stages: { stage: PlanStage; rows: PlanRow[] }[];
};

export function PlanView() {
  const { board, matchesFilters, selectCard, selectedCardId } = useBoard();
  const [horizon, setHorizon] = useState<PlanHorizon>("today");

  const { columns, projectById, total } = useMemo(() => {
    const projectMap = new Map(board.projects.map((p) => [p.id, p]));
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

    return { columns: next, projectById: projectMap, total: sorted.length };
  }, [board.columns, board.projects, board.users, horizon, matchesFilters]);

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
                            {rows.map((row) => {
                              const projects = getCardProjectIds(row)
                                .map((id) => projectById.get(id))
                                .filter(Boolean);
                              const due = dueState(row.dueDate);
                              const dueLabel = formatDueDate(row.dueDate);
                              const prio = PRIORITIES[row.priority];
                              return (
                                <li key={`${key}-${row.id}`}>
                                  <button
                                    type="button"
                                    className={cn(
                                      "board-plan__row",
                                      selectedCardId === row.id && "is-selected",
                                    )}
                                    onClick={() => selectCard(row.id)}
                                  >
                                    <span className="board-plan__row-title">{row.title}</span>
                                    <span className="board-plan__row-meta">
                                      {projects.map((p) => (
                                        <span
                                          key={p!.id}
                                          className="board-chip"
                                          style={{
                                            backgroundColor: `${p!.color}22`,
                                            color: p!.color,
                                          }}
                                        >
                                          {p!.title}
                                        </span>
                                      ))}
                                      {dueLabel ? (
                                        <span className={cn("board-due", due && `is-${due}`)}>
                                          {dueLabel}
                                        </span>
                                      ) : null}
                                      {row.priority >= 4 ? (
                                        <span
                                          className="board-card__prio"
                                          style={{
                                            color: prio.color,
                                            background: prio.bg,
                                          }}
                                          title={prio.label}
                                        >
                                          {prio.short}
                                        </span>
                                      ) : null}
                                    </span>
                                  </button>
                                </li>
                              );
                            })}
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
    </div>
  );
}
