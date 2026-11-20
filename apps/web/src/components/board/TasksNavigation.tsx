"use client";

import type { TasksView } from "@/lib/tasks/types";
import { DepartmentSwitcher } from "./DepartmentSwitcher";
import type { TasksAccess } from "./useTasksAccess";
import { useBoard } from "./BoardProvider";
import styles from "./TaskWorkspace.module.css";

export function openTaskLayout(url: URL) {
  let layout = "table";
  try { layout = localStorage.getItem("office.tasks.layout") ?? layout; } catch { /* Storage is optional. */ }
  url.searchParams.set("view", ["table", "board", "calendar"].includes(layout) ? layout : "table");
}

export function TasksNavigation({ view, access }: { view: TasksView; access: TasksAccess | null }) {
  const { selectProject } = useBoard();
  const sections = [
    { id: "tasks", label: "Задачи" },
    { id: "plan", label: "План" },
    { id: "recurring", label: "Повторяющиеся" },
    ...(access?.canSeeDigest ? [{ id: "digest", label: "Итог" }, { id: "analytics", label: "Аналитика" }] : []),
  ];
  const active = ["table", "board", "calendar"].includes(view) ? "tasks" : view;
  return (
    <nav aria-label="Разделы задач" className={styles.navigation}>
      {sections.map(({ id, label }) => (
        <button type="button" key={id} id={`tasks-section-${id}`}
          aria-current={active === id ? "page" : undefined}
          onClick={() => {
            const url = new URL(window.location.href);
            if (id === "tasks") openTaskLayout(url);
            else if (id === "plan") url.searchParams.delete("view");
            else url.searchParams.set("view", id);
            if (url.href !== window.location.href) window.history.pushState(null, "", url);
          }}>{label}</button>
      ))}
      <button type="button" className={styles.manageProjects} onClick={() => selectProject("__manage__")}>
        Управление проектами
      </button>
      <DepartmentSwitcher access={access} className={styles.department} />
    </nav>
  );
}
