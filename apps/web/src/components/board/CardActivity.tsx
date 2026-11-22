"use client";

import { useEffect, useState } from "react";
import { tasksFetch } from "@/lib/tasks/api";
import type { ActivityItem } from "@/lib/tasks/types";
import styles from "./TaskWorkspace.module.css";

const eventTime = new Intl.DateTimeFormat("ru-RU", {
  dateStyle: "medium",
  timeStyle: "short",
});

export function CardActivity({ cardId }: { cardId: string }) {
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const params = new URLSearchParams({ cardId, limit: "100" });
        const response = await tasksFetch("activity?" + params, { signal: controller.signal });
        if (!response.ok) throw new Error("Activity request failed");
        const data: ActivityItem[] = await response.json();
        if (!controller.signal.aborted) setItems(data);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [cardId, attempt]);

  if (loading) return <p className="muted" role="status">Загрузка ленты…</p>;
  if (failed) return (
    <div>
      <p className="error" role="alert">Не удалось загрузить ленту</p>
      <button type="button" className="btn-ghost" onClick={() => {
        setFailed(false);
        setLoading(true);
        setAttempt((count) => count + 1);
      }}>Повторить</button>
    </div>
  );
  if (items.length === 0) return <p className="muted">Событий пока нет</p>;

  return (
    <ol className={styles.activityList}>
      {items.map((item) => {
        const date = new Date(item.createdAt * 1000);
        return (
          <li key={item.id} className={styles.activityItem}>
            <time dateTime={date.toISOString()}>{eventTime.format(date)}</time>
            <p>{item.message}</p>
          </li>
        );
      })}
    </ol>
  );
}
