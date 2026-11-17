"use client";

import { useCallback, useEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { TasksView } from "@/lib/tasks/types";
import { cn, parseTasksView } from "@/lib/tasks/utils";
import { DepartmentSwitcher } from "./DepartmentSwitcher";
import { useTasksAccess } from "./useTasksAccess";
import styles from "./TasksViewTabs.module.css";

const VIEWS: { id: TasksView; label: string }[] = [
  { id: "plan", label: "План" },
  { id: "board", label: "Доска" },
  { id: "table", label: "Таблица" },
  { id: "calendar", label: "Календарь" },
  { id: "recurring", label: "Повторяющиеся" },
  { id: "digest", label: "Итог" },
  { id: "analytics", label: "Аналитика" },
];

export function TasksViewTabs() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const access = useTasksAccess();
  // «Итог» только руководителю. Пока права не загружены, вкладку не показываем.
  const views = VIEWS.filter((v) => !["digest", "analytics"].includes(v.id) || access?.canSeeDigest);
  const requested = parseTasksView(searchParams.get("view"));
  const view = views.some((v) => v.id === requested) ? requested : "plan";
  const selectedTab=useRef<HTMLButtonElement>(null);
  const keyboardNavigation=useRef(false);
  useEffect(()=>{
    selectedTab.current?.scrollIntoView({block:"nearest",inline:"nearest"});
    if(keyboardNavigation.current) {selectedTab.current?.focus();keyboardNavigation.current=false;}
  },[view]);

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
    <div className={styles.controls}>
      <DepartmentSwitcher access={access} className={styles.department} />
      <div className="board-view-tabs" role="tablist" aria-label="Вид задач">
        {views.map((v) => {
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
              tabIndex={selected ? 0 : -1}
              className={cn(selected && "is-active")}
              onClick={() => setView(v.id)}
              onKeyDown={(e) => {
                if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                e.preventDefault();
                const idx = views.findIndex((x) => x.id === view);
                const delta = e.key === "ArrowRight" ? 1 : -1;
                const next = views[(idx + delta + views.length) % views.length]!;
                keyboardNavigation.current=true;
                setView(next.id);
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
