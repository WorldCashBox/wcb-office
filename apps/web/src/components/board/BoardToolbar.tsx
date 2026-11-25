"use client";

import { useEffect, useRef, useState } from "react";
import { useBoard } from "./BoardProvider";
import { TasksViewTabs } from "./TasksViewTabs";
import { TaskPresets } from "./TaskPresets";
import { IssueSummary } from "./IssueSummary";
import { Select } from "@/components/Select";
import { PRIORITIES, PRIORITY_LEVELS, type CustomFieldFilter, type Priority, type TasksView } from "@/lib/tasks/types";
import { toIsoDate } from "@/lib/tasks/utils";

export function BoardToolbar({ view, showLayouts, dueDate, hasColumnFilters, clearColumnFilters }: {
  view: TasksView;
  showLayouts: boolean;
  dueDate?: string;
  hasColumnFilters: boolean;
  clearColumnFilters: () => void;
}) {
  const {
    board,
    filters,
    setFilters,
    resetFilters,
    hasActiveFilters,
    taskScope,
    openCreate,
    myBoardUserId,
  } = useBoard();

  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersRef = useRef<HTMLDivElement>(null);

  const extraFilterCount = [
    taskScope !== "all",
    filters.dueFrom || filters.dueTo,
    filters.projectId,
    filters.assigneeId,
    filters.priority,
    filters.tagIds.length,
  ].filter(Boolean).length + Object.keys(filters.customFieldFilters).length;

  function setFieldFilter(fieldId: string, value: CustomFieldFilter | null) {
    const next = { ...filters.customFieldFilters };
    if (value) next[fieldId] = value;
    else delete next[fieldId];
    setFilters({ customFieldFilters: next });
  }

  function setFieldRange(fieldId: string, bound: "min" | "max", value: string) {
    const current = filters.customFieldFilters[fieldId];
    const range: CustomFieldFilter = current?.operator === "range"
      ? { ...current }
      : { operator: "range" };
    if (value) range[bound] = value;
    else delete range[bound];
    setFieldFilter(fieldId, range.min || range.max ? range : null);
  }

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
      filtersRef.current?.querySelector("button")?.focus();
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
        placeholder="Найти задачу"
        aria-label="Поиск по задачам"
      />

      <button type="button" className={myBoardUserId && filters.assigneeId === myBoardUserId ? "btn btn-primary" : "btn-ghost"} aria-pressed={!!myBoardUserId && filters.assigneeId === myBoardUserId} disabled={!myBoardUserId} onClick={() => setFilters({ assigneeId: filters.assigneeId === myBoardUserId ? null : myBoardUserId })}>Мои</button>
      <button type="button" className={filters.dueFrom === toIsoDate(new Date()) && filters.dueTo === filters.dueFrom ? "btn btn-primary" : "btn-ghost"} aria-pressed={filters.dueFrom === toIsoDate(new Date()) && filters.dueTo === filters.dueFrom} onClick={() => { const today = toIsoDate(new Date()); const active = filters.dueFrom === today && filters.dueTo === today; setFilters({ dueFrom: active ? "" : today, dueTo: active ? "" : today, issue: null }); }}>Сегодня</button>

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
            <TaskPresets view={view} />
            <div className="board-filters__field"><span>Срок задачи</span><div className="board-filters__range">
              <input className="input" type="date" aria-label="Срок с" value={filters.dueFrom} max={filters.dueTo || undefined} onChange={event => setFilters({ dueFrom: event.target.value, issue: null })} />
              <input className="input" type="date" aria-label="Срок по" value={filters.dueTo} min={filters.dueFrom || undefined} onChange={event => setFilters({ dueTo: event.target.value, issue: null })} />
            </div></div>
            <div className="board-filters__field">
              <span>Кто отвечает</span>
              <Select
                className="board-filters__select"
                searchLabel={board.users.length > 7 ? "Найти сотрудника" : undefined}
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
            {board.tags.some((tag) => !tag.archived) ? (
              <fieldset className="board-filters__group">
                <legend>Теги</legend>
                {board.tags.filter((tag) => !tag.archived).map((tag) => (
                  <label className="board-filters__toggle" key={tag.id}>
                    <input
                      type="checkbox"
                      checked={filters.tagIds.includes(tag.id)}
                      onChange={(event) => setFilters({
                        tagIds: event.target.checked
                          ? [...filters.tagIds, tag.id]
                          : filters.tagIds.filter((id) => id !== tag.id),
                      })}
                    />
                    {tag.name}
                  </label>
                ))}
                <span className="board-filters__hint">Подойдут карточки хотя бы с одним выбранным тегом.</span>
              </fieldset>
            ) : null}
            {board.customFields.filter((field) => !field.archived).map((field) => {
              const filter = filters.customFieldFilters[field.id];
              const value = filter?.operator === "equals" ? filter.value ?? "" : "";
              const options = field.type === "checkbox"
                ? [
                    { value: "", label: "Любое значение" },
                    { value: "__empty__", label: "Не задано" },
                    { value: "true", label: "Да" },
                    { value: "false", label: "Нет" },
                  ]
                : [
                    { value: "", label: "Любое значение" },
                    { value: "__empty__", label: "Не задано" },
                    ...field.options.map((option) => ({ value: option, label: option })),
                  ];
              return (
                <div className="board-filters__field" key={field.id}>
                  <span>{field.name}</span>
                  {field.type === "select" || field.type === "checkbox" ? (
                    <Select
                      className="board-filters__select"
                      aria-label={`Фильтр: ${field.name}`}
                      value={filter?.operator === "empty" ? "__empty__" : value}
                      onChange={(next) => setFieldFilter(
                        field.id,
                        next === "__empty__"
                          ? { operator: "empty" }
                          : next
                            ? { operator: "equals", value: next }
                            : null,
                      )}
                      searchLabel={options.length > 7 ? "Найти значение" : undefined}
                      options={options}
                    />
                  ) : field.type === "text" ? (
                    <>
                      <input
                        className="input"
                        type="text"
                        value={filter?.operator === "contains" ? filter.value ?? "" : ""}
                        disabled={filter?.operator === "empty"}
                        placeholder="Содержит текст"
                        aria-label={`Фильтр: ${field.name}`}
                        onChange={(event) => setFieldFilter(
                          field.id,
                          event.target.value ? { operator: "contains", value: event.target.value } : null,
                        )}
                      />
                      <label className="board-filters__toggle">
                        <input
                          type="checkbox"
                          checked={filter?.operator === "empty"}
                          onChange={(event) => setFieldFilter(field.id, event.target.checked ? { operator: "empty" } : null)}
                        />
                        Не задано
                      </label>
                    </>
                  ) : (
                    <>
                      <div className="board-filters__range">
                        <input
                          className="input"
                          type={field.type === "date" ? "date" : "number"}
                          step={field.type === "number" ? "any" : undefined}
                          value={filter?.operator === "range" ? filter.min ?? "" : ""}
                          disabled={filter?.operator === "empty"}
                          aria-label={`${field.name}: от`}
                          placeholder={field.type === "date" ? undefined : "От"}
                          onChange={(event) => setFieldRange(field.id, "min", event.target.value)}
                        />
                        <input
                          className="input"
                          type={field.type === "date" ? "date" : "number"}
                          step={field.type === "number" ? "any" : undefined}
                          value={filter?.operator === "range" ? filter.max ?? "" : ""}
                          disabled={filter?.operator === "empty"}
                          aria-label={`${field.name}: до`}
                          placeholder={field.type === "date" ? undefined : "До"}
                          onChange={(event) => setFieldRange(field.id, "max", event.target.value)}
                        />
                      </div>
                      <label className="board-filters__toggle">
                        <input
                          type="checkbox"
                          checked={filter?.operator === "empty"}
                          onChange={(event) => setFieldFilter(field.id, event.target.checked ? { operator: "empty" } : null)}
                        />
                        Не задано
                      </label>
                    </>
                  )}
                </div>
              );
            })}

          </div>
        ) : null}
      </div>

      <IssueSummary view={view} />
      {showLayouts && <TasksViewTabs />}

      <div className="board-toolbar__actions" role="group" aria-label="Создать">
        <button
          type="button"
          className="board-toolbar__new"
          onClick={() => openCreate({ kind: "task", dueDate })}
        >
          <span aria-hidden="true">+</span> Создать
        </button>
        {hasActiveFilters || hasColumnFilters ? (
          <button type="button" className="btn-ghost" onClick={() => {
            resetFilters();
            clearColumnFilters();
          }}>
            Сбросить всё
          </button>
        ) : null}
      </div>
    </div>
  );
}
