"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "next/navigation";
import { parseTasksView, toIsoDate } from "@/lib/tasks/utils";
import { useBoard } from "./BoardProvider";
import { Board } from "./Board";
import { BoardToolbar } from "./BoardToolbar";
import { CalendarView } from "./CalendarView";
import { CardModal } from "./CardModal";
import { CreateCardModal } from "./CreateCardModal";
import { DigestView } from "./DigestView";
import { PlanView } from "./PlanView";
import { TableView, type TableFilters } from "./TableView";
import { OperationalAnalytics } from "./OperationalAnalytics";
import analyticsStyles from "./OperationalAnalytics.module.css";
import { RecurringTasks } from "./RecurringTasks";
import { ProjectModal } from "./ProjectModal";
import { useTasksAccess } from "./useTasksAccess";
import { TaskPresets } from "./TaskPresets";
import { TasksNavigation } from "./TasksNavigation";
import styles from "./TaskWorkspace.module.css";

const panelMedia = "(min-width: 1100px)";

function subscribeToPanelMedia(onChange: () => void) {
  const query = window.matchMedia(panelMedia);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

const showsInlinePanel = () => window.matchMedia(panelMedia).matches;
const serverPanelSnapshot = () => false;

export function BoardApp({
  deepProjectId,
  navigationHost,
}: {
  navigationHost: HTMLElement | null;
  deepProjectId?: string | null;
}) {
  const { board, filters, selectedCardId, selectCard, selectProject, toast, clearToast, setFilters, myBoardUserId } = useBoard();
  const searchParams = useSearchParams();
  const access = useTasksAccess();
  const requestedView = parseTasksView(searchParams.get("view"));
  // «Итог» — только руководителю (Tasks всё равно не отдаст ленту доски остальным).
  const view = ["digest", "analytics"].includes(requestedView) && !access?.canSeeDigest ? "plan" : requestedView;
  const [colFilters, setColFilters] = useState<TableFilters>({});
  const [calendarDate, setCalendarDate] = useState(() => toIsoDate(new Date()));
  const isSection = ["plan", "digest", "analytics", "recurring"].includes(view);
  const presetMyOverdue = searchParams.get("filter") === "my-overdue";
  const hasWorkspace = view !== "digest" && view !== "analytics" && view !== "recurring";
  const wide = useSyncExternalStore(subscribeToPanelMedia, showsInlinePanel, serverPanelSnapshot);
  const inlinePanel = wide && hasWorkspace;
  const missingCard = selectedCardId && !board.columns.some((column) => column.cards.some((card) => card.id === selectedCardId));
  const project = board.projects.find((item) => item.id === filters.projectId);

  // Ссылка с главной («Мои просроченные»): применяем пресет один раз при открытии.
  useEffect(() => {
    if (presetMyOverdue && myBoardUserId) {
      setFilters({ assigneeId: myBoardUserId, issue: "overdue" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetMyOverdue, myBoardUserId]);

  useEffect(() => {
    if (deepProjectId && !new URLSearchParams(window.location.search).has("card")) selectProject(deepProjectId);
  }, [deepProjectId, selectProject]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(clearToast, 3200);
    return () => window.clearTimeout(t);
  }, [toast, clearToast]);

  return (
    <div className="board">
      {navigationHost && createPortal(<TasksNavigation view={view} access={access} />, navigationHost)}
      {hasWorkspace ? <BoardToolbar showLayouts={!isSection} dueDate={view === "calendar" ? calendarDate : undefined} hasColumnFilters={view === "table" && Object.keys(colFilters).length > 0} clearColumnFilters={() => setColFilters({})} /> : null}
      {hasWorkspace && <TaskPresets view={view} />}
      {hasWorkspace && project ? (
        <div className={styles.projectContext}>
          <div className={styles.listName}>
            <h2>{project.title}</h2>
            <button type="button" className="btn-ghost" onClick={() => selectProject(project.id)}>О проекте</button>
          </div>
          {project.description && <p className={styles.projectDescription}>{project.description}</p>}
        </div>
      ) : null}
      {missingCard ? (
        <div className={styles.saveError} role="status">
          <span>Задача по этой ссылке недоступна в выбранном отделе.</span>
          <button type="button" className="btn-ghost" onClick={() => selectCard(null)}>Закрыть сообщение</button>
        </div>
      ) : null}

      <div className={styles.workspace}>
        <div
          className={"board-canvas " + styles.canvas + (view === "analytics" ? " " + analyticsStyles.analyticsCanvas : "")}
          role={isSection ? "region" : "tabpanel"}
          id={`tasks-panel-${view}`}
          aria-labelledby={`tasks-${isSection ? "section" : "tab"}-${view}`}
        >
          {view === "plan" ? <PlanView /> : null}
          {view === "table" ? <TableView colFilters={colFilters} setColFilters={setColFilters} /> : null}
          {view === "board" ? <Board /> : null}
          {view === "calendar" ? <CalendarView department={access?.current} selectedIso={calendarDate} setSelectedIso={setCalendarDate} /> : null}
          {view === "recurring" ? <RecurringTasks /> : null}
          {view === "digest" ? <DigestView /> : null}
          {view === "analytics" ? <OperationalAnalytics /> : null}
        </div>
        <CardModal inline={inlinePanel} />
      </div>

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
