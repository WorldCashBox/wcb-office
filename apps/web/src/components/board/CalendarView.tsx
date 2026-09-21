"use client";

import { useMemo, useState } from "react";
import type { CardData, ProjectData } from "@/lib/tasks/types";
import { PRIORITIES } from "@/lib/tasks/types";
import {
  addMonths,
  cn,
  columnKind,
  dueState,
  formatDueDate,
  formatMeetingRange,
  getCardProjectIds,
  isMeetingsColumnTitle,
  monthGridDays,
  sortCardsByPriority,
  sortMeetingsByTime,
  startOfMonth,
  toIsoDate,
} from "@/lib/tasks/utils";
import { useBoard } from "./BoardProvider";

type CalRow = CardData & { columnTitle: string };

const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const CELL_CHIP_LIMIT = 2;

function formatMonthTitle(d: Date): string {
  return d.toLocaleDateString("ru-RU", { month: "long", year: "numeric" });
}

function TaskRow({
  row,
  projectById,
  selected,
  onSelect,
}: {
  row: CalRow;
  projectById: Map<string, ProjectData>;
  selected: boolean;
  onSelect: () => void;
}) {
  const projects = getCardProjectIds(row)
    .map((id) => projectById.get(id))
    .filter(Boolean);
  const due = dueState(row.dueDate);
  const dueLabel = formatDueDate(row.dueDate);
  const prio = PRIORITIES[row.priority];
  const isMeeting = row.kind === "meeting";
  const timeLabel = isMeeting ? formatMeetingRange(row.startTime, row.endTime) : null;

  return (
    <button
      type="button"
      className={cn(
        "board-plan__row",
        isMeeting && "board-plan__row--meeting",
        row.meetingStatus === "cancelled" && "is-cancelled",
        row.meetingStatus === "done" && "is-done-meeting",
        selected && "is-selected",
      )}
      onClick={onSelect}
    >
      <span className="board-plan__row-title">
        {timeLabel ? <span className="board-plan__meeting-time">{timeLabel}</span> : null}
        {timeLabel ? " " : null}
        {row.title}
        {row.meetingStatus === "done" ? " ✓" : null}
      </span>
      <span className="board-plan__row-meta">
        {projects.map((p) => (
          <span
            key={p!.id}
            className="board-chip"
            style={{
              backgroundColor: `${p!.color}22`,
              color: p!.color,
            }}
          >
            {p!.title}
          </span>
        ))}
        {!isMeeting ? <span className="board-muted">{row.columnTitle}</span> : (
          <span className="board-muted">Встреча</span>
        )}
        {!isMeeting && dueLabel ? (
          <span className={cn("board-due", due && `is-${due}`)}>{dueLabel}</span>
        ) : null}
        {!isMeeting && row.priority >= 4 ? (
          <span
            className="board-card__prio"
            style={{ color: prio.color, background: prio.bg }}
            title={prio.label}
          >
            {prio.short}
          </span>
        ) : null}
      </span>
    </button>
  );
}

export function CalendarView() {
  const { board, matchesFilters, selectCard, selectedCardId, addMeeting } = useBoard();
  const todayIso = toIsoDate(new Date());
  const [cursorMonth, setCursorMonth] = useState(() => startOfMonth(new Date()));
  const [selectedIso, setSelectedIso] = useState(todayIso);
  const [showUndated, setShowUndated] = useState(false);
  const [meetingTitle, setMeetingTitle] = useState("");
  const [meetingStart, setMeetingStart] = useState("10:00");
  const [meetingDuration, setMeetingDuration] = useState("60");
  const [addingMeeting, setAddingMeeting] = useState(false);

  const monthIsoPrefix = `${cursorMonth.getFullYear()}-${String(cursorMonth.getMonth() + 1).padStart(2, "0")}`;

  const { byDate, undated, projectById, datedCount, gridDays } = useMemo(() => {
    const projectMap = new Map(board.projects.map((p) => [p.id, p]));
    const dated: CalRow[] = [];
    const noDue: CalRow[] = [];

    for (const col of board.columns) {
      if (columnKind(col.title) === "done" && !isMeetingsColumnTitle(col.title)) continue;
      for (const card of col.cards) {
        if (!matchesFilters(card)) continue;
        if (card.kind === "meeting" && card.meetingStatus === "cancelled") {
          // всё равно показываем в календаре (приглушённо)
        }
        const row: CalRow = { ...card, columnTitle: col.title };
        if (card.dueDate) dated.push(row);
        else if (card.kind !== "meeting") noDue.push(row);
      }
    }

    const map = new Map<string, CalRow[]>();
    for (const row of dated) {
      const key = row.dueDate!;
      const list = map.get(key);
      if (list) list.push(row);
      else map.set(key, [row]);
    }
    for (const [key, list] of map) {
      const meetings = sortMeetingsByTime(list.filter((r) => r.kind === "meeting"));
      const tasks = sortCardsByPriority(list.filter((r) => r.kind !== "meeting"));
      map.set(key, [...meetings, ...tasks]);
    }

    return {
      byDate: map,
      undated: sortCardsByPriority(noDue),
      projectById: projectMap,
      datedCount: dated.length,
      gridDays: monthGridDays(cursorMonth),
    };
  }, [board.columns, board.projects, cursorMonth, matchesFilters]);

  const selectedRows = byDate.get(selectedIso) ?? [];
  const monthDatedCount = useMemo(() => {
    let n = 0;
    for (const [iso, rows] of byDate) {
      if (iso.startsWith(monthIsoPrefix)) n += rows.length;
    }
    return n;
  }, [byDate, monthIsoPrefix]);

  function goToday() {
    const now = new Date();
    setCursorMonth(startOfMonth(now));
    setSelectedIso(toIsoDate(now));
  }

  function shiftMonth(delta: number) {
    const next = addMonths(cursorMonth, delta);
    const nextPrefix = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`;
    setCursorMonth(next);
    setSelectedIso((prev) => {
      if (prev.startsWith(nextPrefix)) return prev;
      if (todayIso.startsWith(nextPrefix)) return todayIso;
      return toIsoDate(next);
    });
  }

  async function createMeetingForDay() {
    const title = meetingTitle.trim();
    if (!title || addingMeeting) return;
    setAddingMeeting(true);
    try {
      const id = await addMeeting({
        title,
        dueDate: selectedIso,
        startTime: meetingStart,
        durationMin: Number(meetingDuration) || 60,
      });
      setMeetingTitle("");
      selectCard(id);
    } catch {
      /* toast */
    } finally {
      setAddingMeeting(false);
    }
  }

  return (
    <div className="board-cal">
      <div className="board-cal__nav" role="group" aria-label="Месяц календаря">
        <button
          type="button"
          className="btn-ghost board-digest__nav"
          aria-label="Предыдущий месяц"
          onClick={() => shiftMonth(-1)}
        >
          ←
        </button>
        <span className="board-cal__title">{formatMonthTitle(cursorMonth)}</span>
        <button
          type="button"
          className="btn-ghost board-digest__nav"
          aria-label="Следующий месяц"
          onClick={() => shiftMonth(1)}
        >
          →
        </button>
        <button type="button" className="board-chip-btn" onClick={goToday}>
          Сегодня
        </button>
        <span className="muted board-plan__count">
          {monthDatedCount === 0
            ? "Нет задач и встреч со сроком в этом месяце"
            : `${monthDatedCount} со сроком`}
          {undated.length > 0 ? ` · ${undated.length} без срока` : ""}
        </span>
      </div>

      {monthDatedCount === 0 ? (
        <p className="empty-hint board-cal__hint">
          В сетке задачи и встречи с датой. Остальные — в блоке «Без срока» ниже.
        </p>
      ) : null}

      <div className="board-cal__grid" role="grid" aria-label="Календарь задач">
        {WEEKDAYS.map((label) => (
          <div key={label} className="board-cal__weekday" role="columnheader">
            {label}
          </div>
        ))}
        {gridDays.map((day) => {
          const iso = toIsoDate(day);
          const inMonth = day.getMonth() === cursorMonth.getMonth();
          const rows = byDate.get(iso) ?? [];
          const visible = rows.slice(0, CELL_CHIP_LIMIT);
          const extra = rows.length - visible.length;
          const isToday = iso === todayIso;
          const isSelected = iso === selectedIso;

          return (
            <div
              key={iso}
              role="gridcell"
              aria-selected={isSelected}
              className={cn(
                "board-cal__cell",
                !inMonth && "is-outside",
                isToday && "is-today",
                isSelected && "is-selected",
                rows.length > 0 && "has-tasks",
              )}
              onClick={() => setSelectedIso(iso)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                if ((e.target as HTMLElement) !== e.currentTarget) return;
                e.preventDefault();
                setSelectedIso(iso);
              }}
              tabIndex={isSelected ? 0 : -1}
            >
              <div className="board-cal__cell-head">
                <span className="board-cal__daynum">{day.getDate()}</span>
                {rows.length > 0 ? (
                  <span className="board-cal__dot" aria-hidden>
                    {rows.length}
                  </span>
                ) : null}
              </div>
              <div className="board-cal__chips">
                {visible.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    className={cn(
                      "board-cal__chip",
                      row.kind === "meeting" && "is-meeting",
                      row.meetingStatus === "cancelled" && "is-cancelled",
                      selectedCardId === row.id && "is-selected",
                    )}
                    title={
                      row.kind === "meeting"
                        ? `${formatMeetingRange(row.startTime, row.endTime) ?? ""} ${row.title}`.trim()
                        : row.title
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedIso(iso);
                      selectCard(row.id);
                    }}
                  >
                    {row.kind === "meeting" && row.startTime ? `${row.startTime} ` : ""}
                    {row.title}
                  </button>
                ))}
                {extra > 0 ? (
                  <span className="board-cal__more" aria-hidden>
                    +{extra}
                  </span>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      <section className="board-cal__day-panel" aria-labelledby="cal-day-heading">
        <h2 id="cal-day-heading" className="board-digest__heading">
          {selectedIso === todayIso
            ? "Сегодня"
            : new Date(selectedIso + "T00:00:00").toLocaleDateString("ru-RU", {
                weekday: "short",
                day: "numeric",
                month: "short",
              })}
          <span className="muted"> {selectedRows.length}</span>
        </h2>
        {selectedRows.length === 0 ? (
          <p className="empty-hint">Нет задач и встреч на этот день</p>
        ) : (
          <ul className="board-plan__list">
            {selectedRows.map((row) => (
              <li key={row.id}>
                <TaskRow
                  row={row}
                  projectById={projectById}
                  selected={selectedCardId === row.id}
                  onSelect={() => selectCard(row.id)}
                />
              </li>
            ))}
          </ul>
        )}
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
                void createMeetingForDay();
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
            onClick={() => void createMeetingForDay()}
          >
            + Встреча
          </button>
        </div>
      </section>

      {undated.length > 0 ? (
        <section className="board-cal__undated" aria-labelledby="cal-undated-heading">
          <div className="board-cal__undated-head">
            <h2 id="cal-undated-heading" className="board-digest__heading">
              Без срока
              <span className="muted"> {undated.length}</span>
            </h2>
            <button
              type="button"
              className="board-chip-btn"
              aria-expanded={showUndated}
              onClick={() => setShowUndated((v) => !v)}
            >
              {showUndated ? "Скрыть" : "Показать"}
            </button>
          </div>
          {showUndated ? (
            <ul className="board-plan__list">
              {undated.map((row) => (
                <li key={row.id}>
                  <TaskRow
                    row={row}
                    projectById={projectById}
                    selected={selectedCardId === row.id}
                    onSelect={() => selectCard(row.id)}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className="empty-hint">
              Не попадают в календарь — у них нет даты срока. Раскройте список или задайте срок в
              карточке.
            </p>
          )}
        </section>
      ) : null}

      {datedCount === 0 && undated.length === 0 ? (
        <p className="empty-hint">Нет задач по текущим фильтрам</p>
      ) : null}
    </div>
  );
}
