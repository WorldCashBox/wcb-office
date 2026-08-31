"use client";

import { useMemo, useState } from "react";
import type { CardData, ProjectData } from "@/lib/kanban/types";
import { PRIORITIES } from "@/lib/kanban/types";
import {
  addMonths,
  cn,
  columnKind,
  dueState,
  formatDueDate,
  getCardProjectIds,
  monthGridDays,
  sortCardsByPriority,
  startOfMonth,
  toIsoDate,
} from "@/lib/kanban/utils";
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

  return (
    <button
      type="button"
      className={cn("board-plan__row", selected && "is-selected")}
      onClick={onSelect}
    >
      <span className="board-plan__row-title">{row.title}</span>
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
        <span className="board-muted">{row.columnTitle}</span>
        {dueLabel ? (
          <span className={cn("board-due", due && `is-${due}`)}>{dueLabel}</span>
        ) : null}
        {row.priority >= 4 ? (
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
  const { board, matchesFilters, selectCard, selectedCardId } = useBoard();
  const todayIso = toIsoDate(new Date());
  const [cursorMonth, setCursorMonth] = useState(() => startOfMonth(new Date()));
  const [selectedIso, setSelectedIso] = useState(todayIso);
  const [showUndated, setShowUndated] = useState(false);

  const monthIsoPrefix = `${cursorMonth.getFullYear()}-${String(cursorMonth.getMonth() + 1).padStart(2, "0")}`;

  const { byDate, undated, projectById, datedCount, gridDays } = useMemo(() => {
    const projectMap = new Map(board.projects.map((p) => [p.id, p]));
    const dated: CalRow[] = [];
    const noDue: CalRow[] = [];

    for (const col of board.columns) {
      if (columnKind(col.title) === "done") continue;
      for (const card of col.cards) {
        if (!matchesFilters(card)) continue;
        const row: CalRow = { ...card, columnTitle: col.title };
        if (card.dueDate) dated.push(row);
        else noDue.push(row);
      }
    }

    const map = new Map<string, CalRow[]>();
    for (const row of sortCardsByPriority(dated)) {
      const key = row.dueDate!;
      const list = map.get(key);
      if (list) list.push(row);
      else map.set(key, [row]);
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
            ? "Нет задач со сроком в этом месяце"
            : `${monthDatedCount} со сроком`}
          {undated.length > 0 ? ` · ${undated.length} без срока` : ""}
        </span>
      </div>

      {monthDatedCount === 0 ? (
        <p className="empty-hint board-cal__hint">
          В сетке только задачи с датой срока. Остальные — в блоке «Без срока» ниже.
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
                      selectedCardId === row.id && "is-selected",
                    )}
                    title={row.title}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedIso(iso);
                      selectCard(row.id);
                    }}
                  >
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
          <p className="empty-hint">Нет задач на этот день</p>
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
