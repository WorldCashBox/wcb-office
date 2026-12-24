"use client";

import { useEffect, useState } from "react";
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
import { ProcessSettings } from "./ProcessSettings";
import { RecurringTasks } from "./RecurringTasks";
import { ProjectModal } from "./ProjectModal";
import { useTasksAccess } from "./useTasksAccess";
import { TasksNavigation } from "./TasksNavigation";
import { EngineeringPanel } from "./EngineeringPanel";
import styles from "./TaskWorkspace.module.css";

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
  const engineeringObserve = searchParams.get("view") === "engjobs" && access?.current !== "engineering";
  const requestedView = parseTasksView(searchParams.get("view"));
  // «Итог» — только руководителю (Tasks всё равно не отдаст ленту доски остальным).
  const rawView = ["digest", "analytics", "rules"].includes(requestedView) && !access?.canSeeDigest ? "plan" : requestedView;
  // В инженерном отделе доска схлопывалась в пустую полосу — оставляем таблицу/календарь.
  const view = access?.current === "engineering" && rawView === "board" ? "table" : rawView;
  const [colFilters, setColFilters] = useState<TableFilters>({});
  const [calendarDate, setCalendarDate] = useState(() => toIsoDate(new Date()));
  const isSection = ["plan", "digest", "analytics", "recurring", "rules"].includes(view);
  const presetMyOverdue = searchParams.get("filter") === "my-overdue";
  const hasWorkspace = view !== "digest" && view !== "analytics" && view !== "recurring" && view !== "rules";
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
    <div className="board" {...(access?.current === "engineering" ? { "data-engineering-board": "" } : {})}>
      {navigationHost && createPortal(<TasksNavigation view={view} access={access} engineeringObserve={engineeringObserve} />, navigationHost)}
      {hasWorkspace && !engineeringObserve ? <BoardToolbar view={view} showLayouts={!isSection} dueDate={view === "calendar" ? calendarDate : undefined} hasColumnFilters={view === "table" && Object.keys(colFilters).length > 0} clearColumnFilters={() => setColFilters({})} /> : null}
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

      {access?.current === "engineering" ? <EngineeringPanel /> : null}
      {engineeringObserve ? <EngineeringPanel readOnly /> : null}
      {access?.current === "engineering" ? <h2 className={styles.engTasksTitle}>Задачи отдела</h2> : null}
      {engineeringObserve ? null : (
      <div className={styles.workspace} {...(access?.current === "engineering" ? { "data-eng": "" } : {})}>
        <div
          className={"board-canvas " + styles.canvas + ((view === "analytics" || view === "rules") ? " " + analyticsStyles.analyticsCanvas : "")}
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
          {view === "rules" ? <ProcessSettings /> : null}
        </div>
      </div>
      )}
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
