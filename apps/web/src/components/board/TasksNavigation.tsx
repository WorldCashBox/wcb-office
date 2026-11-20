"use client";

import { useState } from "react";
import type { TasksView } from "@/lib/tasks/types";
import { visibleProjects } from "@/lib/tasks/utils";
import { useBoard, type TaskScope } from "./BoardProvider";
import { IssueSummary } from "./IssueSummary";
import styles from "./TaskWorkspace.module.css";

export const SCOPE_LABELS: Record<TaskScope, string> = {
  all: "Все задачи",
  mine: "Мои задачи",
  today: "Сегодня",
  upcoming: "Предстоящие",
};

export function TasksNavigation({ view, canSeeDigest }: { view: TasksView; canSeeDigest: boolean }) {
  const { board, taskScope, filters, setFilters, selectProject } = useBoard();
  const [expanded, setExpanded] = useState(false);
  const projects = visibleProjects(board.projects);
  const activeProject = board.projects.find((project) => project.id === filters.projectId);
  const sections = [{ id: "plan", label: "План" }, { id: "recurring", label: "Повторяющиеся" }, ...(canSeeDigest ? [{ id: "digest", label: "Итог" }, { id: "analytics", label: "Аналитика" }] : [])];
  const section = sections.find((item) => item.id === view);
  const label = section?.label ?? activeProject?.title ?? (filters.projectId === "__none__" ? "Без проекта" : SCOPE_LABELS[taskScope]);

  function navigate(scope: TaskScope, projectId: string | null) {
    const url = new URL(window.location.href);
    if (scope === "all") url.searchParams.delete("scope");
    else url.searchParams.set("scope", scope);
    if (section) {
      let layout = "list";
      try { layout = localStorage.getItem("office.tasks.layout") ?? layout; } catch { /* Storage is optional. */ }
      url.searchParams.set("view", ["list", "table", "board", "calendar"].includes(layout) ? layout : "list");
    }
    if (url.searchParams.has("filter")) {
      url.searchParams.delete("filter");
      setFilters({ assigneeId: null, issue: null });
    }
    if (projectId) url.searchParams.set("projectFilter", projectId);
    else url.searchParams.delete("projectFilter");
    if (url.href !== window.location.href) window.history.pushState(null, "", url);
    setExpanded(false);
  }

  return (
    <nav aria-label="Разделы задач" className={styles.navigation}>
      <button
        type="button"
        className={`btn-ghost ${styles.navigationToggle}`}
        onClick={() => setExpanded((previous) => !previous)}
        aria-expanded={expanded}
        aria-controls="task-navigation-links"
      >
        {label} <span aria-hidden="true">⌄</span>
      </button>
      {(!section || view === "plan") && <IssueSummary view={view} />}
      <div className={styles.navigationLinks} id="task-navigation-links" data-expanded={expanded}>
        <div className={styles.sectionLinks}>
        {sections.map((item) => (
          <button key={item.id} type="button" id={`tasks-section-${item.id}`}
            aria-current={item.id === view ? "true" : undefined}
            onClick={() => {
              const url = new URL(window.location.href);
              if (item.id === "plan") url.searchParams.delete("view");
              else url.searchParams.set("view", item.id);
              if (url.href !== window.location.href) window.history.pushState(null, "", url);
              setExpanded(false);
            }}>{item.label}</button>
        ))}
        </div>
        {(Object.keys(SCOPE_LABELS) as TaskScope[]).map((scope) => (
          <button
            key={scope}
            type="button"
            aria-current={!section && taskScope === scope && !filters.projectId ? "true" : undefined}
            onClick={() => navigate(scope, null)}
          >
            {SCOPE_LABELS[scope]}
          </button>
        ))}
        <div className={styles.projectHeading}>
          <button type="button" onClick={() => selectProject("__manage__")}>Проекты <span aria-hidden="true">›</span></button>
        </div>
        {projects.map((project) => (
          <button
            key={project.id}
            type="button"
            aria-current={!section && filters.projectId === project.id ? "true" : undefined}
            onClick={() => navigate("all", project.id)}
          >
            <span>{project.title}</span>
            <span className={styles.projectCount}>{project.taskCount}</span>
          </button>
        ))}
        <button
          type="button"
          aria-current={!section && filters.projectId === "__none__" ? "true" : undefined}
          onClick={() => navigate("all", "__none__")}
        >
          Без проекта
        </button>
      </div>
    </nav>
  );
}
