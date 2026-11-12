"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { tasksFetch } from "@/lib/tasks/api";
import type { ActivityItem } from "@/lib/tasks/types";
import {
  addLocalDays,
  dayBoundsUnix,
  formatDigestClock,
  isDigestWorthyAction,
  startOfLocalDay,
  toIsoDate,
} from "@/lib/tasks/utils";
import { useBoard } from "./BoardProvider";

function isDoneMove(item: ActivityItem): boolean {
  if (item.action !== "card_moved") return false;
  const to = item.meta?.toColumn;
  if (typeof to !== "string") return false;
  const t = to.trim().toLowerCase();
  return t === "готово" || t === "done";
}

function formatDayLabel(d: Date): string {
  const today = toIsoDate(new Date());
  const iso = toIsoDate(d);
  if (iso === today) return "Сегодня";
  const yesterday = toIsoDate(addLocalDays(new Date(), -1));
  if (iso === yesterday) return "Вчера";
  return d.toLocaleDateString("ru-RU", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

function DigestRow({
  item,
  onOpen,
}: {
  item: ActivityItem;
  onOpen: (cardId: string) => void;
}) {
  return (
    <li>
      <button
        type="button"
        className="board-digest__row"
        disabled={!item.cardId}
        onClick={() => item.cardId && onOpen(item.cardId)}
      >
        <time
          className="muted board-digest__row-time"
          dateTime={new Date(item.createdAt * 1000).toISOString()}
        >
          {formatDigestClock(item.createdAt)}
        </time>
        <span className="board-digest__row-main">{item.message}</span>
      </button>
    </li>
  );
}

export function DigestView() {
  const { board, selectCard } = useBoard();
  const [day, setDay] = useState(() => startOfLocalDay(new Date()));
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (target: Date) => {
    setLoading(true);
    setError("");
    const { since, until } = dayBoundsUnix(target);
    const params = new URLSearchParams({
      boardId: board.scope === "all" ? "all" : board.id,
      since: String(since),
      until: String(until),
      limit: "200",
    });
    try {
      const res = await tasksFetch(`activity?${params}`);
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `Активность недоступна (${res.status})`);
      }
      setItems((await res.json()) as ActivityItem[]);
    } catch (e) {
      setItems([]);
      setError(e instanceof Error ? e.message : "Ошибка загрузки");
    } finally {
      setLoading(false);
    }
  }, [board.id, board.scope]);

  useEffect(() => {
    void load(day);
  }, [day, load]);

  const { closed, other } = useMemo(() => {
    // Последний перенос карточки за день — иначе «в Готово» остаётся в Итоге после возврата в работу.
    const lastMoveByCard = new Map<string, ActivityItem>();
    const moves = items
      .filter((item) => item.action === "card_moved" && item.cardId)
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    for (const move of moves) {
      lastMoveByCard.set(move.cardId!, move);
    }

    const closedIds = new Set<string>();
    for (const [cardId, move] of lastMoveByCard) {
      if (isDoneMove(move)) closedIds.add(cardId);
    }

    const done: ActivityItem[] = [];
    const rest: ActivityItem[] = [];
    for (const item of items) {
      if (!isDigestWorthyAction(item.action)) continue;

      if (item.action === "card_moved" && item.cardId) {
        const last = lastMoveByCard.get(item.cardId);
        if (isDoneMove(item)) {
          // В «Закрыто» — только финальный за день перенос в Готово.
          if (last?.id === item.id && closedIds.has(item.cardId)) done.push(item);
          continue;
        }
        rest.push(item);
        continue;
      }

      rest.push(item);
    }
    return { closed: done, other: rest };
  }, [items]);

  const isoValue = toIsoDate(day);

  return (
    <div className="board-digest">
      <div className="board-digest__day" role="group" aria-label="День итога">
        <button
          type="button"
          className="btn-ghost board-digest__nav"
          aria-label="Предыдущий день"
          onClick={() => setDay((d) => addLocalDays(d, -1))}
        >
          ←
        </button>
        <label className="board-digest__date">
          <span className="board-digest__date-label">{formatDayLabel(day)}</span>
          <input
            type="date"
            className="input board-digest__date-input"
            value={isoValue}
            onChange={(e) => {
              if (!e.target.value) return;
              const [y, m, d] = e.target.value.split("-").map(Number);
              if (!y || !m || !d) return;
              setDay(new Date(y, m - 1, d));
            }}
            aria-label="Дата итога"
          />
        </label>
        <button
          type="button"
          className="btn-ghost board-digest__nav"
          aria-label="Следующий день"
          onClick={() => setDay((d) => addLocalDays(d, 1))}
        >
          →
        </button>
      </div>

      {loading ? <p className="empty-hint">Загружаем итог…</p> : null}
      {error ? <p className="error">{error}</p> : null}

      {!loading && !error ? (
        <>
          <section className="board-digest__section" aria-labelledby="digest-closed">
            <h2 id="digest-closed" className="board-digest__heading">
              Закрыто
              <span className="muted"> {closed.length}</span>
            </h2>
            {closed.length === 0 ? (
              <p className="empty-hint">За этот день ничего не закрыли</p>
            ) : (
              <ul className="board-digest__list">
                {closed.map((item) => (
                  <DigestRow key={item.id} item={item} onOpen={selectCard} />
                ))}
              </ul>
            )}
          </section>

          <section className="board-digest__section" aria-labelledby="digest-activity">
            <h2 id="digest-activity" className="board-digest__heading">
              Активность
              <span className="muted"> {other.length}</span>
            </h2>
            {other.length === 0 ? (
              <p className="empty-hint">Нет других событий за день</p>
            ) : (
              <ul className="board-digest__list">
                {other.map((item) => (
                  <DigestRow key={item.id} item={item} onOpen={selectCard} />
                ))}
              </ul>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
