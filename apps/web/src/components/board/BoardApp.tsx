"use client";

import { useCallback, useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { TasksView } from "@/lib/kanban/types";
import { cn, parseTasksView } from "@/lib/kanban/utils";
import { useBoard } from "./BoardProvider";
import { Board } from "./Board";
import { BoardToolbar } from "./BoardToolbar";
import { CardModal } from "./CardModal";
import { DigestView } from "./DigestView";
import { PlanView } from "./PlanView";

const VIEWS: { id: TasksView; label: string }[] = [
  { id: "plan", label: "План" },
  { id: "board", label: "Доска" },
  { id: "digest", label: "Итог" },
];

export function BoardApp({ deepCardId }: { deepCardId?: string | null }) {
  const { selectCard, toast, clearToast } = useBoard();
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

  useEffect(() => {
    if (deepCardId) selectCard(deepCardId);
  }, [deepCardId, selectCard]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(clearToast, 3200);
    return () => window.clearTimeout(t);
  }, [toast, clearToast]);

  return (
    <div className="board">
      <header className="board-head">
        <div className="board-head__titles">
          <h1 className="page-title">Задачи</h1>
          <p className="page-lead">План, доска и итог по дню — одна база задач.</p>
        </div>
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
      </header>

      <BoardToolbar />

      <div
        className="board-canvas"
        role="tabpanel"
        id={`tasks-panel-${view}`}
        aria-labelledby={`tasks-tab-${view}`}
      >
        {view === "plan" ? <PlanView /> : null}
        {view === "board" ? <Board /> : null}
        {view === "digest" ? <DigestView /> : null}
      </div>

      <CardModal />
      {toast ? (
        <div className={`board-toast is-${toast.tone}`} role="status">
          {toast.message}
        </div>
      ) : null}
    </div>
  );
}
