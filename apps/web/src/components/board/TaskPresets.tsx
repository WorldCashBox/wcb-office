"use client";

import { Select } from "@/components/Select";
import { projectFilterOptions } from "@/lib/tasks/utils";
import type { TasksView } from "@/lib/tasks/types";
import { useBoard, type TaskScope } from "./BoardProvider";
import { openTaskLayout } from "./TasksNavigation";

const scopeLabels: Record<TaskScope, string> = {
  all: "Все задачи", mine: "Мои задачи", today: "Сегодня", upcoming: "Предстоящие",
};

export function TaskPresets({ view }: { view: TasksView }) {
  const { board, filters, taskScope, setFilters } = useBoard();
  const options = [
    { value: "", label: "Все проекты" },
    { value: "__none__", label: "Без проекта" },
    ...projectFilterOptions(board.projects),
  ];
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
    <>
      <div className="board-filters__field">
        <span>Выборка задач</span>
        <Select className="board-filters__select" aria-label="Выборка задач" value={taskScope}
          options={Object.entries(scopeLabels).map(([value, label]) => ({ value, label }))}
          onChange={value => apply("scope", value === "all" ? "" : value)} />
      </div>
      <div className="board-filters__field">
        <span>Проект</span>
        <Select className="board-filters__select" aria-label="Проект" value={filters.projectId ?? ""}
          placeholder="Все проекты" searchLabel="Найти проект" options={options}
          onChange={value => apply("projectFilter", value)} />
      </div>
    </>
  );
}
