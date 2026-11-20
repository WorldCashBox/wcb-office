"use client";

import { useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import type { TasksView } from "@/lib/tasks/types";
import { cn, parseTasksView } from "@/lib/tasks/utils";
import { DepartmentSwitcher } from "./DepartmentSwitcher";
import { useTasksAccess } from "./useTasksAccess";
import styles from "./TasksViewTabs.module.css";

const VIEWS: { id: TasksView; label: string }[] = [
  { id: "list", label: "Список" },
  { id: "board", label: "Доска" },
  { id: "table", label: "Таблица" },
  { id: "calendar", label: "Календарь" },
];

export function TasksViewTabs() {
  const searchParams = useSearchParams();
  const access = useTasksAccess();
  const view = parseTasksView(searchParams.get("view"));
  const selectedTab = useRef<HTMLButtonElement>(null);
  const activeIndex = VIEWS.findIndex((item) => item.id === view);

  useEffect(() => {
    if (activeIndex < 0) return;
    selectedTab.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
    try { localStorage.setItem("office.tasks.layout", view); } catch { /* Storage is optional. */ }
  }, [activeIndex, view]);

  function setView(next: TasksView) {
    const url = new URL(window.location.href);
    url.searchParams.set("view", next);
    if (url.href !== window.location.href) window.history.pushState(null, "", url);
  }

  return (
    <div className={styles.controls}>
      <DepartmentSwitcher access={access} className={styles.department} />
      <div className="board-view-tabs" role="tablist" aria-label="Вид задач">
        {VIEWS.map((v, index) => {
          const selected = view === v.id;
          return (
            <button
              key={v.id}
              ref={selected ? selectedTab : undefined}
              type="button"
              role="tab"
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
              {v.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
