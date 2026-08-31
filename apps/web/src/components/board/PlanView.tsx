"use client";

import { useMemo, useState } from "react";
import type { Assignee, CardData } from "@/lib/kanban/types";
import { PRIORITIES } from "@/lib/kanban/types";
import {
  cn,
  columnKind,
  dueInHorizon,
  dueState,
  formatDueDate,
  getCardProjectIds,
  initials,
  sortCardsByPriority,
} from "@/lib/kanban/utils";
import { useBoard } from "./BoardProvider";

type PlanHorizon = "today" | "week";

type PlanRow = CardData & {
  columnTitle: string;
};

function isInPlan(card: CardData, columnTitle: string, horizon: PlanHorizon): boolean {
  const kind = columnKind(columnTitle);
  if (kind === "done") return false;
  const active = kind === "doing" || kind === "review";
  return active || dueInHorizon(card.dueDate, horizon);
}

export function PlanView() {
  const { board, matchesFilters, selectCard, selectedCardId } = useBoard();
  const [horizon, setHorizon] = useState<PlanHorizon>("today");

  const { sections, projectById, total } = useMemo(() => {
    const projectMap = new Map(board.projects.map((p) => [p.id, p]));
    const all: PlanRow[] = [];
    for (const col of board.columns) {
      for (const card of col.cards) {
        if (!matchesFilters(card)) continue;
        if (!isInPlan(card, col.title, horizon)) continue;
        all.push({ ...card, columnTitle: col.title });
      }
    }

    const sorted = sortCardsByPriority(all);
    const nextSections: { user: Assignee | null; rows: PlanRow[] }[] = board.users.map(
      (user) => ({
        user,
        rows: sorted.filter((row) => row.assignees.some((a) => a.id === user.id)),
      }),
    );
    const unassigned = sorted.filter((row) => row.assignees.length === 0);
    if (unassigned.length > 0) {
      nextSections.push({ user: null, rows: unassigned });
    }
    return { sections: nextSections, projectById: projectMap, total: sorted.length };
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
          {total === 0 ? "Нет задач в плане" : `${total} в плане`}
        </span>
      </div>

      <div className="board-plan__sections">
        {sections.map(({ user, rows }) => {
          const key = user?.id ?? "__none__";
          const title = user?.name ?? "Без ответственного";
          return (
            <section key={key} className="board-plan__section" aria-labelledby={`plan-${key}`}>
              <header className="board-plan__section-head">
                {user ? (
                  <span
                    className="board-avatar"
                    style={{ background: user.avatarColor }}
                    aria-hidden
                  >
                    {initials(user.name)}
                  </span>
                ) : (
                  <span className="board-avatar board-avatar--empty" aria-hidden>
                    —
                  </span>
                )}
                <h2 id={`plan-${key}`} className="board-plan__section-title">
                  {title}
                </h2>
                <span className="muted board-plan__section-count">{rows.length}</span>
              </header>
              {rows.length === 0 ? (
                <p className="empty-hint board-plan__empty">Нет задач в плане</p>
              ) : (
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
                            <span className="board-muted">{row.columnTitle}</span>
                            {dueLabel ? (
                              <span className={cn("board-due", due && `is-${due}`)}>
                                {dueLabel}
                              </span>
                            ) : null}
                            {row.priority >= 4 ? (
                              <span
                                className="board-card__prio"
                                style={{ color: prio.color, background: prio.bg }}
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
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
