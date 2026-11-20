"use client";

import { useEffect, useRef, useState } from "react";
import { projectFilterOptions } from "@/lib/tasks/utils";
import type { TasksView } from "@/lib/tasks/types";
import { useBoard, type TaskScope } from "./BoardProvider";
import { IssueSummary } from "./IssueSummary";
import { openTaskLayout } from "./TasksNavigation";
import styles from "./TaskWorkspace.module.css";

const scopeLabels: Record<TaskScope, string> = {
  all: "Все задачи", mine: "Мои задачи", today: "Сегодня", upcoming: "Предстоящие",
};

export function TaskPresets({ view }: { view: TasksView }) {
  const { board, filters, taskScope, setFilters } = useBoard();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const options = [
    { value: "", label: "Все проекты" },
    { value: "__none__", label: "Без проекта" },
    ...projectFilterOptions(board.projects),
  ];
  const selected = options.find(({ value }) => value === (filters.projectId ?? ""));
  const results = options.filter(({ label }) => label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  function apply(key: "scope" | "projectFilter", value: string) {
    const url = new URL(window.location.href);
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
    if (view === "plan") openTaskLayout(url);
    if (key === "scope" && url.searchParams.has("filter")) {
      url.searchParams.delete("filter");
      setFilters({ assigneeId: null, issue: null });
    }
    if (url.href !== window.location.href) window.history.pushState(null, "", url);
  }

  return (
    <div className={styles.presets} role="group" aria-label="Быстрые фильтры задач">
      <select aria-label="Выборка задач" value={taskScope}
        onChange={(event) => apply("scope", event.target.value === "all" ? "" : event.target.value)}>
        {Object.entries(scopeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <div className={styles.projectPicker} ref={root}
        onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) {
            event.stopPropagation();
            setOpen(false);
            trigger.current?.focus();
          }
        }}>
        <button type="button" ref={trigger} aria-expanded={open} aria-controls={open ? "task-project-options" : undefined}
          onClick={() => { setQuery(""); setOpen(!open); }}>
          {selected?.label ?? "Все проекты"} <span aria-hidden="true">▾</span>
        </button>
        {open && <div className={styles.projectMenu} id="task-project-options">
          <input className="input" autoFocus aria-label="Найти проект" placeholder="Найти проект"
            value={query} onChange={(event) => setQuery(event.target.value)} />
          <div className={styles.projectOptions}>
            {results.map(({ value, label }) => <button type="button" key={value} aria-pressed={value === (filters.projectId ?? "")}
              onClick={() => {
                apply("projectFilter", value);
                setOpen(false);
                trigger.current?.focus();
              }}>{label}</button>)}
            {!results.length && <span role="status">Проекты не найдены</span>}
          </div>
        </div>}
      </div>
      <IssueSummary view={view} />
    </div>
  );
}
