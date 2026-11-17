"use client";

import { useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { parseTasksView } from "@/lib/tasks/utils";
import { useBoard } from "./BoardProvider";
import { Board } from "./Board";
import { BoardToolbar } from "./BoardToolbar";
import { CalendarView } from "./CalendarView";
import { CardModal } from "./CardModal";
import { CreateCardModal } from "./CreateCardModal";
import { DigestView } from "./DigestView";
import { PlanView } from "./PlanView";
import { TableView } from "./TableView";
import { OperationalAnalytics } from "./OperationalAnalytics";
import analyticsStyles from "./OperationalAnalytics.module.css";
import { ProjectModal } from "./ProjectModal";
import { useTasksAccess } from "./useTasksAccess";
import { RecurringTasks } from "./RecurringTasks";

export function BoardApp({
  deepCardId,
  deepProjectId,
}: {
  deepCardId?: string | null;
  deepProjectId?: string | null;
}) {
  const { selectCard, selectProject, toast, clearToast, setFilters, myBoardUserId } = useBoard();
  const searchParams = useSearchParams();
  const access = useTasksAccess();
  const requestedView = parseTasksView(searchParams.get("view"));
  // «Итог» — только руководителю (Tasks всё равно не отдаст ленту доски остальным).
  const view = ["digest", "analytics"].includes(requestedView) && !access?.canSeeDigest ? "plan" : requestedView;
  const presetMyOverdue = searchParams.get("filter") === "my-overdue";

  // Ссылка с главной («Мои просроченные»): применяем пресет один раз при открытии.
  useEffect(() => {
    if (presetMyOverdue && myBoardUserId) {
      setFilters({ assigneeId: myBoardUserId, overdueOnly: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetMyOverdue, myBoardUserId]);

  useEffect(() => {
    if (deepCardId) selectCard(deepCardId);
  }, [deepCardId, selectCard]);

  useEffect(() => {
    if (deepProjectId) selectProject(deepProjectId);
  }, [deepProjectId, selectProject]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(clearToast, 3200);
    return () => window.clearTimeout(t);
  }, [toast, clearToast]);

  return (
    <div className="board">
      {view !== "analytics" && view !== "recurring" ? <BoardToolbar /> : null}

      <div
        className={"board-canvas" + (view === "analytics" ? " " + analyticsStyles.analyticsCanvas : "")}
        role="tabpanel"
        id={`tasks-panel-${view}`}
        aria-labelledby={`tasks-tab-${view}`}
      >
        {view === "plan" ? <PlanView /> : null}
        {view === "table" ? <TableView /> : null}
        {view === "board" ? <Board /> : null}
        {view === "calendar" ? <CalendarView department={access?.current} /> : null}
        {view === "digest" ? <DigestView /> : null}
        {view === "analytics" ? <OperationalAnalytics /> : null}
        {view === "recurring" ? <RecurringTasks /> : null}
      </div>

      <CardModal />
      <CreateCardModal />
      <ProjectModal />
      {toast ? (
        <div className={`board-toast is-${toast.tone}`} role="status">
          {toast.message}
        </div>
      ) : null}
    </div>
  );
}
