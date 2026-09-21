"use client";

import { useMemo, useState } from "react";
import type { Assignee, CardData } from "@/lib/tasks/types";
import {
  PLAN_STAGE_LABEL,
  PLAN_STAGE_ORDER,
  cn,
  formatMeetingRange,
  initials,
  isBackgroundTask,
  isMeetingInPlan,
  planStage,
  sortCardsByPriority,
  sortMeetingsByTime,
  type PlanHorizon,
  type PlanStage,
} from "@/lib/tasks/utils";
import { useBoard } from "./BoardProvider";
import { PlanTaskRow } from "./PlanTaskRow";

type PlanRow = CardData & {
  columnTitle: string;
  stage: PlanStage;
};

type BackgroundRow = CardData & {
  columnTitle: string;
};

type MeetingRow = CardData & {
  columnTitle: string;
};

type PlanColumn = {
  user: Assignee | null;
  rows: PlanRow[];
  stages: { stage: PlanStage; rows: PlanRow[] }[];
};

export function PlanView() {
  const { board, matchesFilters, selectCard, selectedCardId, addMeeting } = useBoard();
  const [horizon, setHorizon] = useState<PlanHorizon>("today");
  const [meetingTitle, setMeetingTitle] = useState("");
  const [meetingStart, setMeetingStart] = useState("10:00");
  const [meetingDuration, setMeetingDuration] = useState("60");
  const [addingMeeting, setAddingMeeting] = useState(false);

  const projectById = useMemo(
    () => new Map(board.projects.map((p) => [p.id, p])),
    [board.projects],
  );

  const { columns, total } = useMemo(() => {
    const all: PlanRow[] = [];

    for (const col of board.columns) {
      for (const card of col.cards) {
        if (!matchesFilters(card)) continue;
        const stage = planStage(col.title, card.dueDate, horizon, undefined, card.kind);
        if (!stage) continue;
        all.push({ ...card, columnTitle: col.title, stage });
      }
    }

    const sorted = sortCardsByPriority(all);

    function buildColumn(user: Assignee | null, rows: PlanRow[]): PlanColumn {
      const stages = PLAN_STAGE_ORDER.map((stage) => ({
        stage,
        rows: rows.filter((r) => r.stage === stage),
      })).filter((g) => g.rows.length > 0);
      return { user, rows, stages };
    }

    const next: PlanColumn[] = [];
    for (const user of board.users) {
      const rows = sorted.filter((row) => row.assignees.some((a) => a.id === user.id));
      if (rows.length === 0) continue;
      next.push(buildColumn(user, rows));
    }
    const unassigned = sorted.filter((row) => row.assignees.length === 0);
    if (unassigned.length > 0) {
      next.push(buildColumn(null, unassigned));
    }

    return { columns: next, total: sorted.length };
  }, [board.columns, board.users, horizon, matchesFilters]);

  const meetingRows = useMemo(() => {
    const all: MeetingRow[] = [];
    for (const col of board.columns) {
      for (const card of col.cards) {
        if (!matchesFilters(card)) continue;
        if (!isMeetingInPlan(card, horizon)) continue;
        all.push({ ...card, columnTitle: col.title });
      }
    }
    return sortMeetingsByTime(all);
  }, [board.columns, horizon, matchesFilters]);

  const backgroundRows = useMemo(() => {
    const all: BackgroundRow[] = [];
    for (const col of board.columns) {
      for (const card of col.cards) {
        if (!matchesFilters(card)) continue;
        if (!isBackgroundTask(col.title, card.dueDate, horizon, undefined, card.kind)) continue;
        all.push({ ...card, columnTitle: col.title });
      }
    }
    return sortCardsByPriority(all);
  }, [board.columns, horizon, matchesFilters]);

  async function createMeetingQuick() {
    const title = meetingTitle.trim();
    if (!title || addingMeeting) return;
    const duration = Number(meetingDuration) || 60;
    setAddingMeeting(true);
    try {
      const dueDate = new Date().toISOString().slice(0, 10);
      // для горизонта «неделя» — сегодня всё равно ок как дефолт быстрого создания
      const id = await addMeeting({
        title,
        dueDate,
        startTime: meetingStart,
        durationMin: duration,
      });
      setMeetingTitle("");
      selectCard(id);
    } catch {
      /* toast already */
    } finally {
      setAddingMeeting(false);
    }
  }

  return (
    <div className="board-plan">
      <div className="board-plan__horizon" role="group" aria-label="Горизонт плана">
        <button
          type="button"
          className={cn("board-chip-btn", horizon === "today" && "is-active")}
          aria-pressed={horizon === "today"}
          onClick={() => setHorizon("today")}
        >
          Сегодня
        </button>
        <button
          type="button"
          className={cn("board-chip-btn", horizon === "week" && "is-active")}
          aria-pressed={horizon === "week"}
          onClick={() => setHorizon("week")}
        >
          Неделя
        </button>
        <span className="muted board-plan__count">
          {total === 0
            ? horizon === "today"
              ? "Нет задач на сегодня"
              : "Нет задач на эту неделю"
            : horizon === "today"
              ? `${total} на сегодня`
              : `${total} на неделю`}
          {meetingRows.length > 0 ? ` · ${meetingRows.length} встреч` : ""}
        </span>
      </div>

      <section className="board-plan__meetings" aria-labelledby="plan-meetings-heading">
        <div className="board-plan__meetings-head">
          <h2 id="plan-meetings-heading" className="board-digest__heading">
            Встречи
            <span className="muted"> {meetingRows.length}</span>
          </h2>
        </div>
        {meetingRows.length === 0 ? (
          <p className="empty-hint">Нет запланированных встреч на этот срок</p>
        ) : (
          <ul className="board-plan__list">
            {meetingRows.map((row) => (
              <li key={`mtg-${row.id}`}>
                <button
                  type="button"
                  className={cn(
                    "board-plan__row board-plan__row--meeting",
                    selectedCardId === row.id && "is-selected",
                  )}
                  onClick={() => selectCard(row.id)}
                >
                  <span className="board-plan__row-title">
                    <span className="board-plan__meeting-time">
                      {formatMeetingRange(row.startTime, row.endTime) ?? "—"}
                    </span>{" "}
                    {row.title}
                  </span>
                  <span className="board-plan__row-meta">
                    {row.assignees[0] ? (
                      <span className="board-plan__row-assignee" title={row.assignees[0].name}>
                        <span
                          className="board-avatar board-avatar--sm"
                          style={{ background: row.assignees[0].avatarColor }}
                          aria-hidden
                        >
                          {initials(row.assignees[0].name)}
                        </span>
                        <span>{row.assignees[0].name}</span>
                      </span>
                    ) : (
                      <span className="board-muted">Без участника</span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {horizon === "today" ? (
          <div className="board-plan__meeting-add">
            <input
              className="input"
              value={meetingTitle}
              onChange={(e) => setMeetingTitle(e.target.value)}
              placeholder="Новая встреча…"
              aria-label="Название встречи"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void createMeetingQuick();
                }
              }}
            />
            <input
              className="input board-plan__meeting-time-input"
              type="time"
              value={meetingStart}
              onChange={(e) => setMeetingStart(e.target.value)}
              aria-label="Начало"
            />
            <input
              className="input board-plan__meeting-duration-input"
              type="number"
              min={15}
              step={15}
              value={meetingDuration}
              onChange={(e) => setMeetingDuration(e.target.value)}
              aria-label="Длительность, мин"
              title="Длительность, мин"
            />
            <button
              type="button"
              className="btn btn-primary"
              disabled={addingMeeting || !meetingTitle.trim()}
              onClick={() => void createMeetingQuick()}
            >
              + Встреча
            </button>
          </div>
        ) : null}
      </section>

      <div className="board-plan__main">
        {columns.length === 0 ? (
          <p className="empty-hint board-plan__empty-all">
            {horizon === "today"
              ? "Поставьте срок «сегодня» у задач, которые планируете закрыть"
              : "Поставьте срок на эту неделю у задач плана"}
          </p>
        ) : (
          <div className="board-plan__scroll board-scroll">
            {columns.map((col) => {
              const key = col.user?.id ?? "__none__";
              const title = col.user?.name ?? "Без ответственного";
              return (
                <div key={key} className="board-col-wrap board-plan__col-wrap">
                  <section
                    className="board-column board-plan__column"
                    aria-labelledby={`plan-col-${key}`}
                  >
                    <div className="board-column__inner">
                      <header className="board-column__head board-plan__col-head">
                        {col.user ? (
                          <span
                            className="board-avatar"
                            style={{ background: col.user.avatarColor }}
                            aria-hidden
                          >
                            {initials(col.user.name)}
                          </span>
                        ) : (
                          <span className="board-avatar board-avatar--empty" aria-hidden>
                            —
                          </span>
                        )}
                        <h2 id={`plan-col-${key}`} className="board-column__title">
                          {title}
                        </h2>
                        <span className="board-column__count">{col.rows.length}</span>
                      </header>

                      <div className="board-column__cards board-plan__cards">
                        {col.stages.map(({ stage, rows }) => (
                          <div key={stage} className="board-plan__stage">
                            <h3 className="board-plan__stage-label">
                              {PLAN_STAGE_LABEL[stage]}
                            </h3>
                            <ul className="board-plan__list">
                              {rows.map((row) => (
                                <li key={`${key}-${row.id}`}>
                                  <PlanTaskRow
                                    row={row}
                                    projectById={projectById}
                                    selected={selectedCardId === row.id}
                                    onSelect={selectCard}
                                  />
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>
                    </div>
                  </section>
                </div>
              );
            })}
          </div>
        )}

        {backgroundRows.length > 0 ? (
          <details className="board-plan__background">
            <summary className="board-plan__background-summary">
              <span>
                На фоне
                <span className="muted"> {backgroundRows.length}</span>
              </span>
            </summary>
            <ul className="board-plan__list board-plan__list--compact board-plan__background-list">
              {backgroundRows.map((row) => (
                <li key={`bg-${row.id}`}>
                  <PlanTaskRow
                    row={row}
                    projectById={projectById}
                    selected={selectedCardId === row.id}
                    compact
                    showAssignee
                    showColumnTitle
                    onSelect={selectCard}
                  />
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
    </div>
  );
}
