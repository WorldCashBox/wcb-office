"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useBoard } from "./BoardProvider";
import { Select } from "@/components/Select";
import { PRIORITIES, PRIORITY_LEVELS, type Priority } from "@/lib/tasks/types";
import { projectFilterOptions } from "@/lib/tasks/utils";

function IconTask({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M9 11l3 3L22 4"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconMeeting({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect
        x="3"
        y="5"
        width="18"
        height="16"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.75"
      />
      <path d="M3 10h18" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      <path d="M8 3v4M16 3v4" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      <path d="M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" />
    </svg>
  );
}

function IconProject({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconProjects({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4 6h6v6H4V6zm10 0h6v6h-6V6zM4 16h6v6H4v-6zm10 0h6v6h-6v-6z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
    </svg>
  );
}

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
    openCreate,
  } = useBoard();

  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersRef = useRef<HTMLDivElement>(null);

  const extraFilterCount = [
    filters.projectId,
    filters.assigneeId,
    filters.priority,
    filters.overdueOnly,
  ].filter(Boolean).length;

  const selectedProject =
    filters.projectId && filters.projectId !== "__none__"
      ? board.projects.find((p) => p.id === filters.projectId)
      : null;
  const selectedAssignee = filters.assigneeId
    ? board.users.find((u) => u.id === filters.assigneeId)
    : null;

  const chips = useMemo(() => {
    const items: { key: string; label: string; clear: () => void }[] = [];
    if (filters.projectId === "__none__") {
      items.push({
        key: "project",
        label: "Без проекта",
        clear: () => setFilters({ projectId: null }),
      });
    } else if (selectedProject) {
      items.push({
        key: "project",
        label: selectedProject.title,
        clear: () => setFilters({ projectId: null }),
      });
    }
    if (selectedAssignee) {
      items.push({
        key: "assignee",
        label: selectedAssignee.name,
        clear: () => setFilters({ assigneeId: null }),
      });
    }
    if (filters.priority) {
      items.push({
        key: "priority",
        label: `Приоритет ${PRIORITIES[filters.priority].short}`,
        clear: () => setFilters({ priority: null }),
      });
    }
    if (filters.overdueOnly) {
      items.push({
        key: "overdue",
        label: "Просроченные",
        clear: () => setFilters({ overdueOnly: false }),
      });
    }
    return items;
  }, [filters, selectedProject, selectedAssignee, setFilters]);

  useEffect(() => {
    if (!filtersOpen) return;
    function onDoc(e: MouseEvent) {
      const t = e.target as HTMLElement | null;
      if (!t) return;
      if (filtersRef.current?.contains(t)) return;
      if (t.closest(".ui-select__menu")) return;
      setFiltersOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (document.querySelector(".ui-select__menu")) return;
      setFiltersOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      window.removeEventListener("keydown", onKey);
    };
  }, [filtersOpen]);

  return (
    <div className="board-toolbar">
      <input
        className="input board-toolbar__search"
        value={filters.search}
        onChange={(e) => setFilters({ search: e.target.value })}
        placeholder="Поиск"
        aria-label="Поиск по задачам"
      />

      <div className="board-toolbar__cluster" ref={filtersRef}>
        <button
          type="button"
          className={extraFilterCount ? "btn btn-primary" : "btn-ghost"}
          aria-expanded={filtersOpen}
          aria-controls="board-filters-panel"
          onClick={() => setFiltersOpen((v) => !v)}
        >
          Фильтры{extraFilterCount ? ` (${extraFilterCount})` : ""}
        </button>

        {filtersOpen ? (
          <div
            id="board-filters-panel"
            className="board-filters"
            role="group"
            aria-label="Фильтры задач"
          >
            <div className="board-filters__field">
              <span>Проект</span>
              <Select
                className="board-filters__select"
                aria-label="Проект"
                value={filters.projectId ?? ""}
                placeholder="Все проекты"
                onChange={(v) => setFilters({ projectId: v || null })}
                options={[
                  { value: "", label: "Все проекты" },
                  { value: "__none__", label: "Без проекта" },
                  ...projectFilterOptions(board.projects),
                ]}
              />
            </div>
            <div className="board-filters__field">
              <span>Кто отвечает</span>
              <Select
                className="board-filters__select"
                aria-label="Кто отвечает"
                value={filters.assigneeId ?? ""}
                placeholder="Все"
                onChange={(v) => setFilters({ assigneeId: v || null })}
                options={[
                  { value: "", label: "Все" },
                  ...board.users.map((u) => ({ value: u.id, label: u.name })),
                ]}
              />
            </div>
            <div className="board-filters__field">
              <span>Приоритет</span>
              <Select
                className="board-filters__select"
                aria-label="Приоритет"
                value={filters.priority != null ? String(filters.priority) : ""}
                placeholder="Любой"
                onChange={(v) =>
                  setFilters({
                    priority: v ? (Number(v) as Priority) : null,
                  })
                }
                options={[
                  { value: "", label: "Любой" },
                  ...PRIORITY_LEVELS.map((p) => ({
                    value: String(p),
                    label: PRIORITIES[p].label,
                  })),
                ]}
              />
            </div>
            <label className="board-filters__toggle">
              <input
                type="checkbox"
                checked={filters.overdueOnly}
                onChange={(e) => setFilters({ overdueOnly: e.target.checked })}
              />
              Только просроченные
            </label>
          </div>
        ) : null}

        {chips.map((chip) => (
          <button
            key={chip.key}
            type="button"
            className="board-filter-chip"
            onClick={chip.clear}
            aria-label={`Снять фильтр: ${chip.label}`}
          >
            {chip.label}
            <span aria-hidden="true">×</span>
          </button>
        ))}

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
      </div>

      <div className="board-toolbar__actions" role="group" aria-label="Создать">
        <button
          type="button"
          className="board-toolbar__icon-btn"
          onClick={() => openCreate({ kind: "task" })}
          aria-label="Новая задача"
          title="Новая задача"
        >
          <IconTask />
        </button>
        <button
          type="button"
          className="board-toolbar__icon-btn"
          onClick={() => openCreate({ kind: "meeting" })}
          aria-label="Новая встреча"
          title="Новая встреча"
        >
          <IconMeeting />
        </button>
        <button
          type="button"
          className="board-toolbar__icon-btn is-primary"
          onClick={() => selectProject("__new__")}
          aria-label="Новый проект"
          title="Новый проект"
        >
          <IconProject />
        </button>
        <button
          type="button"
          className="board-toolbar__icon-btn"
          onClick={() => selectProject(selectedProject ? selectedProject.id : "__manage__")}
          aria-label={selectedProject ? "Править проект" : "Проекты"}
          title={selectedProject ? "Править проект" : "Проекты"}
        >
          <IconProjects />
        </button>
        {hasActiveFilters ? (
          <button type="button" className="btn-ghost" onClick={resetFilters}>
            Сбросить
            <span className="board-toolbar__count">
              {filterStats.visible}/{filterStats.total}
            </span>
          </button>
        ) : (
          <span className="muted board-toolbar__stats">{filterStats.total}</span>
        )}
      </div>
    </div>
  );
}
