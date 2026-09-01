"use client";

import { useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { parseTasksView } from "@/lib/kanban/utils";
import { useBoard } from "./BoardProvider";
import { Board } from "./Board";
import { BoardToolbar } from "./BoardToolbar";
import { CalendarView } from "./CalendarView";
import { CardModal } from "./CardModal";
import { DigestView } from "./DigestView";
import { PlanView } from "./PlanView";
import { ProjectBar } from "./ProjectBar";
import { ProjectModal } from "./ProjectModal";

export function BoardApp({ deepCardId }: { deepCardId?: string | null }) {
  const { selectCard, toast, clearToast } = useBoard();
  const searchParams = useSearchParams();
  const view = parseTasksView(searchParams.get("view"));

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
      <BoardToolbar />
      <ProjectBar />

      <div
        className="board-canvas"
        role="tabpanel"
        id={`tasks-panel-${view}`}
        aria-labelledby={`tasks-tab-${view}`}
      >
        {view === "plan" ? <PlanView /> : null}
        {view === "board" ? <Board /> : null}
        {view === "calendar" ? <CalendarView /> : null}
        {view === "digest" ? <DigestView /> : null}
      </div>

      <CardModal />
      <ProjectModal />
      {toast ? (
        <div className={`board-toast is-${toast.tone}`} role="status">
          {toast.message}
        </div>
      ) : null}
    </div>
  );
}
