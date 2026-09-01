"use client";

import { useState } from "react";
import { useBoard } from "./BoardProvider";
import { cardHasNoProjects, cn, visibleProjects } from "@/lib/kanban/utils";

export function ProjectBar() {
  const { board, filters, setFilters, selectProject } = useBoard();
  const [showArchived, setShowArchived] = useState(false);

  const projects = visibleProjects(board.projects, { includeArchived: showArchived });
  const archivedCount = board.projects.filter((p) => p.status === "done").length;
  const unassignedCount = board.columns.reduce(
    (n, col) => n + col.cards.filter((c) => cardHasNoProjects(c)).length,
    0,
  );

  return (
    <div className="board-project-bar">
      <div className="board-project-bar__row">
        <span className="board-project-bar__label">Проекты</span>

        <button
          type="button"
          onClick={() => setFilters({ projectId: null })}
          aria-pressed={!filters.projectId}
          className={cn(
            "board-project-chip",
            !filters.projectId && "is-active",
          )}
        >
          Все
        </button>

        {unassignedCount > 0 ? (
          <button
            type="button"
            onClick={() =>
              setFilters({
                projectId: filters.projectId === "__none__" ? null : "__none__",
              })
            }
            aria-pressed={filters.projectId === "__none__"}
            aria-label={`Без проекта, ${unassignedCount} задач`}
            className={cn(
              "board-project-chip is-muted",
              filters.projectId === "__none__" && "is-active",
            )}
          >
            Без проекта ({unassignedCount})
          </button>
        ) : null}

        {projects.map((p) => {
          const active = filters.projectId === p.id;
          const archived = p.status === "done";
          return (
            <div key={p.id} className="board-project-chip-wrap">
              <button
                type="button"
                onClick={() => setFilters({ projectId: active ? null : p.id })}
                aria-pressed={active}
                aria-label={`Фильтр: ${p.title}, ${p.taskCount} задач`}
                title={`${p.title} · ${p.taskCount} задач`}
                className={cn(
                  "board-project-chip",
                  active && "is-active",
                  archived && "is-archived",
                )}
                style={
                  active
                    ? { backgroundColor: p.color, borderColor: "transparent", color: "#fff" }
                    : undefined
                }
              >
                <span
                  className="board-project-chip__dot"
                  style={{ backgroundColor: p.color }}
                  aria-hidden
                />
                {p.title}
                <span className="board-project-chip__count">({p.taskCount})</span>
              </button>
              <button
                type="button"
                onClick={() => selectProject(p.id)}
                aria-label={`Карточка проекта ${p.title}`}
                title="Описание проекта"
                className={cn("board-project-chip__info", active && "is-visible")}
              >
                i
              </button>
            </div>
          );
        })}

        <button
          type="button"
          onClick={() => selectProject("__new__")}
          className="board-project-chip is-dashed"
        >
          + Новый
        </button>

        {archivedCount > 0 ? (
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            aria-pressed={showArchived}
            className={cn("board-project-chip is-ghost", showArchived && "is-active")}
          >
            {showArchived ? "Скрыть архив" : `Архив (${archivedCount})`}
          </button>
        ) : null}
      </div>
    </div>
  );
}
