"use client";

import type { CardData } from "@/lib/tasks/types";
import { columnKind, formatMeetingRangeForCard, isMeetingsColumnTitle, meetingLocalDate, toIsoDate } from "@/lib/tasks/utils";
import { useBoard } from "./BoardProvider";
import styles from "./CalendarAgenda.module.css";

function offsetDay(date: Date, amount: number) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + amount);
}

const clock = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const dayLabel = new Intl.DateTimeFormat("ru-RU", { weekday: "short", day: "numeric", month: "short" });

function scheduled(card: CardData, date: Date): { start: number; label: string; card: CardData } | null {
  const range = card.kind === "meeting" ? card : card.workBlock;
  if (!range) return null;
  const start = range.startsAt ? Date.parse(range.startsAt) : NaN;
  const end = range.endsAt ? Date.parse(range.endsAt) : NaN;
  if (!(end > start)) {
    if (card.kind !== "meeting" || meetingLocalDate(card) !== toIsoDate(date)) return null;
    const time = formatMeetingRangeForCard(card);
    return time ? { start: +new Date(`${toIsoDate(date)}T${card.startTime ?? "00:00"}`), label: time, card } : null;
  }
  const midnight = +date;
  const next = +offsetDay(date, 1);
  if (start >= next || end <= midnight) return null;
  const from = clock.format(Math.max(start, midnight));
  const to = end >= next ? "24:00" : clock.format(end);
  return { start, label: `${from}–${to}`, card };
}

export function CalendarAgenda({ mode, date, onDateChange }: {
  mode: "day" | "week";
  date: string;
  onDateChange: (date: string) => void;
}) {
  const { board, matchesFilters, selectCard, selectedCardId } = useBoard();
  const anchor = new Date(`${date}T00:00:00`);
  const span = mode === "week" ? 7 : 1;
  const first = mode === "week" ? offsetDay(anchor, -((anchor.getDay() + 6) % 7)) : anchor;
  const days = Array.from({ length: span }, (_, index) => offsetDay(first, index));
  const cards = board.columns
    .filter((column) => columnKind(column.title) !== "done" || isMeetingsColumnTitle(column.title))
    .flatMap((column) => column.cards.filter(matchesFilters));

  return (
    <section aria-label={mode === "day" ? "Расписание на день" : "Расписание на неделю"}>
      <div className="board-cal__nav">
        <button type="button" className="btn-ghost" aria-label="Предыдущий период" onClick={() => onDateChange(toIsoDate(offsetDay(anchor, -span)))}>←</button>
        <span className="board-cal__title">{dayLabel.format(first)}{mode === "week" ? ` – ${dayLabel.format(days[6])}` : ""}</span>
        <button type="button" className="btn-ghost" aria-label="Следующий период" onClick={() => onDateChange(toIsoDate(offsetDay(anchor, span)))}>→</button>
        <button type="button" className="board-chip-btn" onClick={() => onDateChange(toIsoDate(new Date()))}>Сегодня</button>
      </div>
      <div className={styles.days} data-week={mode === "week"}>
        {days.map((day) => {
          const iso = toIsoDate(day);
          const times = cards.map((card) => scheduled(card, day)).filter((entry): entry is NonNullable<typeof entry> => !!entry)
            .sort((left, right) => left.start - right.start);
          const deadlines = cards.filter((card) => card.kind === "task" && card.dueDate === iso);
          return (
            <section className={styles.day} key={iso} aria-label={dayLabel.format(day)}>
              <h3>{dayLabel.format(day)}</h3>
              {times.map(({ card, label }) => (
                <button type="button" className={styles.entry} key={card.id} aria-current={card.id === selectedCardId ? "true" : undefined} onClick={() => selectCard(card.id)}>
                  <span>{label} {card.kind === "meeting" ? "Встреча" : "Рабочий блок"}</span>
                  {card.title}
                </button>
              ))}
              {deadlines.map((card) => (
                <button type="button" className={styles.entry} key={`due-${card.id}`} aria-current={card.id === selectedCardId ? "true" : undefined} onClick={() => selectCard(card.id)}>
                  <span>Срок</span>{card.title}
                </button>
              ))}
              {!times.length && !deadlines.length ? <p className="board-muted">Пусто</p> : null}
            </section>
          );
        })}
      </div>
    </section>
  );
}
