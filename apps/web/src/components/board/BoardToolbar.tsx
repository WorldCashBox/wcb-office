"use client";

import { useBoard } from "./BoardProvider";
import { Select } from "@/components/Select";
import { PRIORITIES, PRIORITY_LEVELS } from "@/lib/kanban/types";
import { projectFilterOptions } from "@/lib/kanban/utils";

export function BoardToolbar() {
  const {
    board,
    filters,
    setFilters,
    resetFilters,
    hasActiveFilters,
    filterStats,
    myBoardUserId,
    selectProject,
  } = useBoard();

  const selectedId =
    filters.projectId && filters.projectId !== "__none__" ? filters.projectId : null;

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
        <div className="board-toolbar__project">
          <Select
            className="board-toolbar__select"
            aria-label="Фильтр по проекту"
            value={filters.projectId ?? ""}
            placeholder="Все проекты"
            onChange={(v) => setFilters({ projectId: v || null })}
            options={[
              { value: "", label: "Все проекты" },
              { value: "__none__", label: "Без проекта" },
              ...projectFilterOptions(board.projects),
            ]}
          />
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => selectProject("__new__")}
          >
            Новый проект
          </button>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => selectProject(selectedId ?? "__manage__")}
          >
            {selectedId ? "Править" : "Проекты"}
          </button>
        </div>
        <Select
          className="board-toolbar__select"
          aria-label="Ответственный"
          value={filters.assigneeId ?? ""}
          placeholder="Все"
          onChange={(v) => setFilters({ assigneeId: v || null })}
          options={[
            { value: "", label: "Все" },
            ...board.users.map((u) => ({ value: u.id, label: u.name })),
          ]}
        />
        <Select
          className="board-toolbar__select"
          aria-label="Приоритет"
          value={filters.priority != null ? String(filters.priority) : ""}
          placeholder="Любой приоритет"
          onChange={(v) =>
            setFilters({
              priority: v ? (Number(v) as 1 | 2 | 3 | 4 | 5) : null,
            })
          }
          options={[
            { value: "", label: "Любой приоритет" },
            ...PRIORITY_LEVELS.map((p) => ({
              value: String(p),
              label: PRIORITIES[p].label,
            })),
          ]}
        />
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
