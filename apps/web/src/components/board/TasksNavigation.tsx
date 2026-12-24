"use client";

import { useLayoutEffect, useRef } from "react";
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

export function TasksNavigation({ view, access, engineeringObserve = false }: { view: TasksView; access: TasksAccess | null; engineeringObserve?: boolean }) {
  const { selectProject } = useBoard();
  const sections = [
    { id: "tasks", label: "Задачи" },
    { id: "plan", label: "План" },
    { id: "recurring", label: "Повторяющиеся" },
    ...(access?.current !== "engineering" ? [{ id: "engjobs", label: "Задачи инженеров" }] : []),
    ...(access?.canSeeDigest ? [{ id: "digest", label: "Итог" }, { id: "analytics", label: "Аналитика" }, { id: "rules", label: "Правила" }] : []),
  ];
  const active = engineeringObserve ? "engjobs" : ["table", "board", "calendar"].includes(view) ? "tasks" : view;
  const trackRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const track = trackRef.current;
    const button = track?.querySelector<HTMLButtonElement>('[aria-current="page"]');
    if (!track || !button) return;

    const align = () => {
      track.style.setProperty("--selection-left", button.offsetLeft + "px");
      track.style.setProperty("--selection-width", button.offsetWidth + "px");
    };

    align();
    const observer = new ResizeObserver(align);
    for (const item of track.querySelectorAll("button")) observer.observe(item);
    return () => observer.disconnect();
  }, [active, access?.canSeeDigest]);

  return (
    <nav aria-label="Разделы задач" className={styles.navigation}>
      <div className={styles.sectionTrack} ref={trackRef}>
        <span className={styles.selection} aria-hidden="true" />
        {sections.map(({ id, label }) => (
          <button type="button" key={id} id={`tasks-section-${id}`}
            aria-current={active === id ? "page" : undefined}
            onClick={() => {
              const url = new URL(window.location.href);
              if (id === "engjobs") {
                if (access?.canSwitch) {
                  window.sessionStorage.setItem("tasks.department", "engineering");
                  window.location.href = "/tasks?department=engineering";
                  return;
                }
                window.location.href = "/tasks?view=engjobs";
                return;
              } else if (id === "tasks") openTaskLayout(url);
              else if (id === "plan") url.searchParams.delete("view");
              else url.searchParams.set("view", id);
              if (id !== "engjobs") url.searchParams.delete("job");
              if (url.href !== window.location.href) window.history.pushState(null, "", url);
            }}>{label}</button>
        ))}
      </div>
      <button type="button" className={styles.manageProjects} onClick={() => selectProject("__manage__")}>
        Управление проектами
      </button>
      <DepartmentSwitcher access={access} className={styles.department} />
    </nav>
  );
}
