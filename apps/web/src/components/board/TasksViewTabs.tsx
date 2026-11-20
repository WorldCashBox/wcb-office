"use client";

import { useEffect } from "react";
import { useSearchParams } from "next/navigation";
import type { TasksView } from "@/lib/tasks/types";
import { cn, parseTasksView } from "@/lib/tasks/utils";
import styles from "./TasksViewTabs.module.css";

const VIEWS: { id: TasksView; label: string; path: string }[] = [
  { id: "table", label: "Таблица", path: "M3 4h18v16H3z M3 9h18 M3 14h18 M9 9v11" },
  { id: "board", label: "Доска", path: "M3 4h4v14H3z M10 4h4v8h-4z M17 4h4v11h-4z" },
  { id: "calendar", label: "Календарь", path: "M3 6h18v15H3z M7 3v5 M17 3v5 M3 11h18" },
];

export function TasksViewTabs() {
  const searchParams = useSearchParams();
  const view = parseTasksView(searchParams.get("view"));
  const activeIndex = VIEWS.findIndex((item) => item.id === view);

  useEffect(() => {
    if (activeIndex < 0) return;
    try { localStorage.setItem("office.tasks.layout", view); } catch { /* Storage is optional. */ }
  }, [activeIndex, view]);

  function setView(next: TasksView) {
    const url = new URL(window.location.href);
    url.searchParams.set("view", next);
    if (url.href !== window.location.href) window.history.pushState(null, "", url);
  }

  return (
    <div className={`board-view-tabs ${styles.layouts}`} role="tablist" aria-label="Вид задач">
      {VIEWS.map((v, index) => {
        const selected = view === v.id;
        return (
          <button
            key={v.id}
            type="button"
            role="tab"
            title={v.label}
            aria-label={v.label}
            id={`tasks-tab-${v.id}`}
            aria-selected={selected}
            aria-controls={`tasks-panel-${v.id}`}
            tabIndex={index === Math.max(activeIndex, 0) ? 0 : -1}
            className={cn(selected && "is-active")}
            onClick={() => setView(v.id)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              e.preventDefault();
              const delta = e.key === "ArrowRight" ? 1 : -1;
              const next = VIEWS[(index + delta + VIEWS.length) % VIEWS.length]!;
              setView(next.id);
              document.getElementById(`tasks-tab-${next.id}`)?.focus();
            }}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
              strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
              <path d={v.path} />
            </svg>
          </button>
        );
      })}
    </div>
  );
}
