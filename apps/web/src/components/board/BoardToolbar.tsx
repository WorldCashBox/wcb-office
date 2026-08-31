"use client";

import { useBoard } from "./BoardProvider";
import { PRIORITIES, PRIORITY_LEVELS } from "@/lib/kanban/types";

export function BoardToolbar() {
  const {
    board,
    filters,
    setFilters,
    resetFilters,
    hasActiveFilters,
    filterStats,
    myBoardUserId,
  } = useBoard();

  return (
    <div className="board-toolbar">
      <input
        className="input board-toolbar__search"
        value={filters.search}
        onChange={(e) => setFilters({ search: e.target.value })}
        placeholder="Поиск…"
        aria-label="Поиск по задачам"
      />
      <div className="board-toolbar__filters">
        <select
          className="input"
          value={filters.projectId ?? ""}
          onChange={(e) => setFilters({ projectId: e.target.value || null })}
          aria-label="Проект"
        >
          <option value="">Все проекты</option>
          <option value="__none__">Без проекта</option>
          {board.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
        <select
          className="input"
          value={filters.assigneeId ?? ""}
          onChange={(e) => setFilters({ assigneeId: e.target.value || null })}
          aria-label="Ответственный"
        >
          <option value="">Все</option>
          {board.users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </select>
        <select
          className="input"
          value={filters.priority ?? ""}
          onChange={(e) =>
            setFilters({
              priority: e.target.value ? (Number(e.target.value) as 1 | 2 | 3 | 4 | 5) : null,
            })
          }
          aria-label="Приоритет"
        >
          <option value="">Любой приоритет</option>
          {PRIORITY_LEVELS.map((p) => (
            <option key={p} value={p}>
              {PRIORITIES[p].label}
            </option>
          ))}
        </select>
        <label className="board-check">
          <input
            type="checkbox"
            checked={filters.overdueOnly}
            onChange={(e) => setFilters({ overdueOnly: e.target.checked })}
          />
          Просроченные
        </label>
      </div>
      <div className="board-toolbar__actions">
        {myBoardUserId ? (
          <button
            type="button"
            className={filters.assigneeId === myBoardUserId ? "btn btn-primary" : "btn-ghost"}
            onClick={() =>
              setFilters({
                assigneeId: filters.assigneeId === myBoardUserId ? null : myBoardUserId,
              })
            }
          >
            Мои
          </button>
        ) : null}
        {hasActiveFilters ? (
          <button type="button" className="btn-ghost" onClick={resetFilters}>
            Сбросить ({filterStats.visible}/{filterStats.total})
          </button>
        ) : (
          <span className="muted board-toolbar__stats">{filterStats.total} задач</span>
        )}
      </div>
    </div>
  );
}
