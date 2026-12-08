"use client";

import Link from "next/link";
import { api } from "@/lib/api";
import { useEffect, useMemo, useState } from "react";
import type { CardData, CustomFieldData, ProjectData } from "@/lib/tasks/types";
import type { CSSProperties } from "react";
import { PRIORITIES } from "@/lib/tasks/types";
import {
  addMonths,
  cn,
  columnKind,
  dueState,
  formatDueDate,
  formatMeetingRangeForCard,
  getCardProjectIds,
  isMeetingsColumnTitle,
  meetingLocalDate,
  monthGridDays,
  sortCardsByPriority,
  sortMeetingsByTime,
  startOfMonth,
  toIsoDate,
} from "@/lib/tasks/utils";
import { useBoard } from "./BoardProvider";
import { CalendarAgenda } from "./CalendarAgenda";
import agendaStyles from "./CalendarAgenda.module.css";

type CalRow = CardData & { columnTitle: string };

const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const CELL_CHIP_LIMIT = 2;

function formatMonthTitle(d: Date): string {
  return d.toLocaleDateString("ru-RU", { month: "long", year: "numeric" });
}

function TaskRow({
  row,
  projectById,
  customFieldById,
  selected,
  onSelect,
}: {
  row: CalRow;
  projectById: Map<string, ProjectData>;
  customFieldById: Map<string, CustomFieldData>;
  selected: boolean;
  onSelect: () => void;
}) {
  const projects = getCardProjectIds(row)
    .map((id) => projectById.get(id))
    .filter(Boolean);
  const due = columnKind(row.foreign?.statusTitle ?? row.columnTitle) === "done" ? null : dueState(row.dueDate);
  const dueLabel = formatDueDate(row.dueDate);
  const prio = PRIORITIES[row.priority];
  const isMeeting = row.kind === "meeting";
  const timeLabel = isMeeting ? formatMeetingRangeForCard(row) : null;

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
        {row.tags.map((tag) => (
          <span
            key={tag.id}
            className="board-chip board-metadata-chip"
            style={{ "--tag-color": tag.color } as CSSProperties}
          >
            {tag.name}
          </span>
        ))}
        {Object.entries(row.customFieldValues)
          .filter(([, value]) => value !== "")
          .slice(0, 2)
          .map(([fieldId, value]) => {
            const field = customFieldById.get(fieldId);
            if (!field) return null;
            return (
              <span key={fieldId} className="board-chip board-metadata-value">
                <span>{field.name}:</span> {value}
              </span>
            );
          })}
        {!isMeeting ? <span className="board-muted">{row.columnTitle}</span> : (
          <span className="board-muted">Встреча</span>
        )}
        {!isMeeting && dueLabel ? (
          <span className={cn("board-due", due && `is-${due}`)}>{due === "overdue" ? "Просрочено " : ""}{dueLabel}</span>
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

export function CalendarView({ department, selectedIso, setSelectedIso }: {
  department?: string;
  selectedIso: string;
  setSelectedIso: React.Dispatch<React.SetStateAction<string>>;
}) {
  const { board, matchesFilters, selectCard, selectedCardId, hasActiveFilters } = useBoard();
  const todayIso = toIsoDate(new Date());
  const [cursorMonth, setCursorMonth] = useState(() => startOfMonth(new Date(selectedIso + "T00:00:00")));
  const [showUndated, setShowUndated] = useState(false);
  const [mode, setMode] = useState<"day" | "week" | "month">("month");

  const monthIsoPrefix = `${cursorMonth.getFullYear()}-${String(cursorMonth.getMonth() + 1).padStart(2, "0")}`;

  const [forecast, setForecast] = useState<{schedule_id:string;date:string;title:string;department:string}[]>([]);
  const [forecastError, setForecastError] = useState("");
  const [engJobs, setEngJobs] = useState<{
    id: string;
    title: string;
    status: string;
    startsAt: string | null;
    endsAt: string | null;
    assigneeName?: string;
  }[]>([]);
  useEffect(() => {
    let alive = true;
    setForecast([]);setForecastError("");
    if(!department || hasActiveFilters) return () => {alive=false;};
    api<{items:typeof forecast}>(`/api/v1/task-schedules/calendar/month?year=${cursorMonth.getFullYear()}&month=${cursorMonth.getMonth()+1}&department=${encodeURIComponent(department)}`)
      .then(result => {if(alive){setForecast(result.items);setForecastError("");}})
      .catch(() => {if(alive)setForecastError("Не удалось загрузить плановые повторения.");});
    return () => {alive=false;};
  }, [cursorMonth, board.columns, department, hasActiveFilters]);

  useEffect(() => {
    let alive = true;
    if (department !== "engineering") {
      setEngJobs([]);
      return () => { alive = false; };
    }
    api<{ jobs: typeof engJobs }>("/api/v1/engineering/state")
      .then((res) => {
        if (!alive) return;
        setEngJobs(
          (res.jobs || [])
            .filter((job) => job.startsAt && job.status !== "done")
            .map((job) => ({
              id: job.id,
              title: job.title,
              status: job.status,
              startsAt: job.startsAt,
              endsAt: job.endsAt,
              assigneeName: (job as { assigneeName?: string }).assigneeName,
            })),
        );
      })
      .catch(() => {
        if (alive) setEngJobs([]);
      });
    return () => { alive = false; };
  }, [department, cursorMonth, board.columns]);

  const { byDate, undated, projectById, customFieldById, datedCount, gridDays } = useMemo(() => {
    const projectMap = new Map(board.projects.map((p) => [p.id, p]));
    const customFieldMap = new Map(board.customFields.map((field) => [field.id, field]));
    const dated: CalRow[] = [];
    const noDue: CalRow[] = [];
    const boardIds = new Set(board.columns.flatMap((col) => col.cards.map((card) => card.id)));

    for (const col of board.columns) {
      if (columnKind(col.title) === "done" && !isMeetingsColumnTitle(col.title)) continue;
      for (const card of col.cards) {
        if (!matchesFilters(card)) continue;
        const row: CalRow = { ...card, columnTitle: col.title };
        const dateKey = card.kind === "meeting" ? meetingLocalDate(card) : card.dueDate;
        if (dateKey) dated.push({ ...row, dueDate: dateKey });
        else if (card.kind !== "meeting") noDue.push(row);
      }
    }

    for (const job of engJobs) {
      if (!job.startsAt) continue;
      const dateKey = job.startsAt.slice(0, 10);
      if (!dateKey) continue;
      // Уже есть карточка доски с тем же слотом — не дублируем.
      if (boardIds.has(job.id)) continue;
      const synthetic: CalRow = {
        id: `engjob:${job.id}`,
        columnId: "engineering",
        projectId: null,
        projectIds: [],
        tags: [],
        customFieldValues: {},
        title: job.title || "Инженерная заявка",
        description: job.assigneeName ? `Инженер: ${job.assigneeName}` : null,
        priority: 3,
        dueDate: dateKey,
        estimateMin: null,
        kind: "task",
        startTime: null,
        endTime: null,
        startsAt: job.startsAt,
        endsAt: job.endsAt,
        workBlock: job.startsAt && job.endsAt ? { startsAt: job.startsAt, endsAt: job.endsAt } : null,
        meetingStatus: null,
        order: 0,
        assignees: [],
        subtasks: [],
        attachments: [],
        columnTitle: job.status === "waiting" ? "Ожидание" : "Инженерия",
      };
      dated.push(synthetic);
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
      customFieldById: customFieldMap,
      datedCount: dated.length,
      gridDays: monthGridDays(cursorMonth),
    };
  }, [board.columns, board.projects, board.customFields, cursorMonth, matchesFilters, engJobs]);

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

  const modes = (
    <div role="group" aria-label="Период календаря" className={agendaStyles.actions}>
      {([["day", "День"], ["week", "Неделя"], ["month", "Месяц"]] as const).map(([key, label]) => (
        <button key={key} type="button" className={cn("board-chip-btn", mode === key && "is-active")} aria-pressed={mode === key} onClick={() => setMode(key)}>
          {label}
        </button>
      ))}
    </div>
  );

  if (mode !== "month") {
    return <div className="board-cal">{modes}<CalendarAgenda mode={mode} date={selectedIso} department={department} onDateChange={(date) => {
      setSelectedIso(date);
      setCursorMonth(startOfMonth(new Date(`${date}T00:00:00`)));
    }} /></div>;
  }

  return (
    <div className="board-cal">
      {modes}
        {forecastError ? <p role="alert" className="error">{forecastError}</p> : null}
        {hasActiveFilters ? <p className="muted">Плановые повторения видны после сброса фильтров.</p> : null}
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
          {undated.length > 0 ? `, ${undated.length} без срока` : ""}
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
                {forecast.filter(item => item.date === iso).slice(0, 2).map(item => <Link key={item.schedule_id}
                  className="board-cal__chip" title="Плановое повторение"
                  href={`/tasks?view=recurring&schedule=${item.schedule_id}`}
                  onClick={e => e.stopPropagation()}>Повторение: {item.title}</Link>)}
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
                        ? `${formatMeetingRangeForCard(row) ?? ""} ${row.title}`.trim()
                        : row.title
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedIso(iso);
                      if (!row.id.startsWith("engjob:")) selectCard(row.id);
                    }}
                  >
                    {row.kind === "meeting"
                      ? `${formatMeetingRangeForCard(row)?.split("–")[0] ?? ""} `
                      : ""}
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
        {forecast.filter(item => item.date === selectedIso).map(item => <p key={item.schedule_id}><Link href={`/tasks?view=recurring&schedule=${item.schedule_id}`}>Повторение: {item.title}</Link></p>)}
        <div className="board-cal__day-head">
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
        </div>
        {selectedRows.length === 0 ? (
          <p className="empty-hint">Нет задач и встреч на этот день</p>
        ) : (
          <ul className="board-plan__list">
            {selectedRows.map((row) => (
              <li key={row.id}>
                <TaskRow
                  row={row}
                  projectById={projectById}
                  customFieldById={customFieldById}
                  selected={selectedCardId === row.id}
                  onSelect={() => selectCard(row.id)}
                />
              </li>
            ))}
          </ul>
        )}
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
                    customFieldById={customFieldById}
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
