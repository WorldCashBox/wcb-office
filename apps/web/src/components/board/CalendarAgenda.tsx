"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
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

function engAsCard(job: {
  id: string;
  title: string;
  startsAt: string | null;
  endsAt: string | null;
}): CardData | null {
  if (!job.startsAt || !job.endsAt) return null;
  return {
    id: `engjob:${job.id}`,
    columnId: "engineering",
    projectId: null,
    projectIds: [],
    tags: [],
    customFieldValues: {},
    title: job.title || "Инженерная заявка",
    description: null,
    priority: 3,
    dueDate: job.startsAt.slice(0, 10),
    estimateMin: null,
    kind: "task",
    startTime: null,
    endTime: null,
    startsAt: job.startsAt,
    endsAt: job.endsAt,
    workBlock: { startsAt: job.startsAt, endsAt: job.endsAt },
    meetingStatus: null,
    order: 0,
    assignees: [],
    subtasks: [],
    attachments: [],
  };
}

export function CalendarAgenda({ mode, date, onDateChange, department }: {
  mode: "day" | "week";
  date: string;
  onDateChange: (date: string) => void;
  department?: string;
}) {
  const { board, matchesFilters, selectCard, selectedCardId } = useBoard();
  const [engCards, setEngCards] = useState<CardData[]>([]);
  const anchor = new Date(`${date}T00:00:00`);
  const span = mode === "week" ? 7 : 1;
  const first = mode === "week" ? offsetDay(anchor, -((anchor.getDay() + 6) % 7)) : anchor;
  const days = Array.from({ length: span }, (_, index) => offsetDay(first, index));
  const boardCards = board.columns
    .filter((column) => columnKind(column.title) !== "done" || isMeetingsColumnTitle(column.title))
    .flatMap((column) => column.cards.filter(matchesFilters));
  const cards = [...boardCards, ...engCards];

  useEffect(() => {
    let alive = true;
    if (department !== "engineering") {
      setEngCards([]);
      return () => { alive = false; };
    }
    api<{ jobs: { id: string; title: string; status: string; startsAt: string | null; endsAt: string | null }[] }>("/api/v1/engineering/state")
      .then((res) => {
        if (!alive) return;
        const boardIds = new Set(board.columns.flatMap((col) => col.cards.map((card) => card.id)));
        setEngCards(
          (res.jobs || [])
            .filter((job) => job.status !== "done" && job.startsAt && job.endsAt && !boardIds.has(job.id))
            .map(engAsCard)
            .filter((card): card is CardData => !!card),
        );
      })
      .catch(() => {
        if (alive) setEngCards([]);
      });
    return () => { alive = false; };
  }, [department, date, board.columns]);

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
          const deadlines = cards.filter((card) => card.kind === "task" && card.dueDate === iso && !card.id.startsWith("engjob:"));
          return (
            <section className={styles.day} key={iso} aria-label={dayLabel.format(day)}>
              <h3>{dayLabel.format(day)}</h3>
              {times.map(({ card, label }) => (
                <button
                  type="button"
                  className={styles.entry}
                  key={card.id}
                  aria-current={card.id === selectedCardId ? "true" : undefined}
                  onClick={() => { if (!card.id.startsWith("engjob:")) selectCard(card.id); }}
                >
                  <span>{label} {card.kind === "meeting" ? "Встреча" : card.id.startsWith("engjob:") ? "Инженерия" : "Рабочий блок"}</span>
                  {card.title}
                </button>
              ))}
              {deadlines.map((card) => (
                <button type="button" className={styles.entry} key={`due-${card.id}`} aria-current={card.id === selectedCardId ? "true" : undefined} onClick={() => { if (!card.id.startsWith("engjob:")) selectCard(card.id); }}>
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
