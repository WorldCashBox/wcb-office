"use client";

import { useCallback } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { TasksView } from "@/lib/tasks/types";
import { cn, parseTasksView } from "@/lib/tasks/utils";

const VIEWS: { id: TasksView; label: string }[] = [
  { id: "plan", label: "План" },
  { id: "board", label: "Доска" },
  { id: "table", label: "Таблица" },
  { id: "calendar", label: "Календарь" },
  { id: "digest", label: "Итог" },
];

export function TasksViewTabs() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const view = parseTasksView(searchParams.get("view"));

  const setView = useCallback(
    (next: TasksView) => {
      const params = new URLSearchParams(searchParams.toString());
      if (next === "plan") params.delete("view");
      else params.set("view", next);
      const q = params.toString();
      router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  return (
    <div className="board-view-tabs" role="tablist" aria-label="Вид задач">
      {VIEWS.map((v) => {
        const selected = view === v.id;
        return (
          <button
            key={v.id}
            type="button"
            role="tab"
            id={`tasks-tab-${v.id}`}
            aria-selected={selected}
            aria-controls={`tasks-panel-${v.id}`}
            tabIndex={selected ? 0 : -1}
            className={cn(selected && "is-active")}
            onClick={() => setView(v.id)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              e.preventDefault();
              const idx = VIEWS.findIndex((x) => x.id === view);
              const delta = e.key === "ArrowRight" ? 1 : -1;
              const next = VIEWS[(idx + delta + VIEWS.length) % VIEWS.length]!;
              setView(next.id);
            }}
          >
            {v.label}
          </button>
        );
      })}
    </div>
  );
}
