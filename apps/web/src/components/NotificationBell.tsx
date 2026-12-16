"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { drawAttention } from "@/lib/attention";
import type { NotificationPrefs, OfficeNotification, UnreadCount } from "@/lib/notifications";

const POLL_MS = 30_000;
const REMINDER_KIND = "office.crm.reminder";

function isReminder(item: OfficeNotification): boolean {
  return (item.tags || []).includes(REMINDER_KIND) || item.title === "Напоминание";
}

function formatWhen(iso: string | null): string {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    return d.toLocaleString("ru-RU", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function getFocusable(root: HTMLElement): HTMLElement[] {
  const nodes = root.querySelectorAll<HTMLElement>(
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  );
  return Array.from(nodes).filter((el) => !el.hasAttribute("disabled") && el.tabIndex !== -1);
}

export function NotificationBell() {
  const router = useRouter();
  const panelId = useId();
  const liveId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(0);
  const [items, setItems] = useState<OfficeNotification[]>([]);
  const [loading, setLoading] = useState(false);
  const [liveMessage, setLiveMessage] = useState("");
  const [reminders, setReminders] = useState<OfficeNotification[]>([]);
  const announcedCountRef = useRef<number | null>(null);
  const attentionRef = useRef<NotificationPrefs["attention"] | null>(null);

  const refreshCount = useCallback(async () => {
    try {
      const data = await api<UnreadCount>("/api/v1/notifications/unread-count");
      const prev = announcedCountRef.current;
      announcedCountRef.current = data.count;
      setCount(data.count);
      if (prev !== null && data.count > prev) {
        try {
          attentionRef.current ??= (
            await api<NotificationPrefs>("/api/v1/notifications/preferences")
          ).attention;
          const fresh = await api<OfficeNotification[]>(
            "/api/v1/notifications?limit=3&unread_only=true",
          );
          const pops = fresh.filter(isReminder);
          if (pops.length) {
            setReminders((prev) => {
              const seen = new Set(prev.map((row) => row.id));
              return [...pops.filter((row) => !seen.has(row.id)), ...prev].slice(0, 5);
            });
            const pageVisible = document.visibilityState === "visible" && document.hasFocus();
            if (pageVisible && typeof Notification !== "undefined") {
              const show = () => {
                for (const row of pops) {
                  try {
                    const note = new Notification(row.title || "Напоминание", {
                      body: row.body,
                      tag: "crm-remind-" + row.id,
                    });
                    note.onclick = () => {
                      window.focus();
                      note.close();
                      if (row.entity_url) router.push(row.entity_url);
                    };
                  } catch {
                    /* browser blocked the popup */
                  }
                }
              };
              if (Notification.permission === "granted") show();
              else if (Notification.permission === "default") {
                void Notification.requestPermission().then((state) => {
                  if (state === "granted") show();
                });
              }
            }
          }
          drawAttention(attentionRef.current, data.count, fresh);
        } catch {
          /* attention is best-effort */
        }
      }
      if (prev !== null && prev !== data.count) {
        setLiveMessage(
          data.count > 0
            ? `Непрочитанных уведомлений: ${data.count}`
            : "Нет непрочитанных уведомлений",
        );
      }
    } catch {
      /* ignore — may be logged out */
    }
  }, [router]);

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await api<OfficeNotification[]>("/api/v1/notifications?limit=20");
      setItems(rows);
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  }, []);

  const closePanel = useCallback(() => {
    setOpen(false);
    queueMicrotask(() => triggerRef.current?.focus());
  }, []);

  useEffect(() => {
    const reset = () => {
      attentionRef.current = null;
    };
    window.addEventListener("office-notif-prefs", reset);
    return () => window.removeEventListener("office-notif-prefs", reset);
  }, []);

  useEffect(() => {
    void refreshCount();
    const id = window.setInterval(() => void refreshCount(), POLL_MS);
    return () => window.clearInterval(id);
  }, [refreshCount]);

  useEffect(() => {
    if (!open) return;
    void loadList();
  }, [open, loadList]);

  useEffect(() => {
    const refresh = () => {
      void refreshCount();
      if (open) void loadList();
    };
    window.addEventListener("office:messages-changed", refresh);
    return () => window.removeEventListener("office:messages-changed", refresh);
  }, [open, refreshCount, loadList]);

  useEffect(() => {
    if (!open || !panelRef.current) return;
    const panel = panelRef.current;
    const focusable = getFocusable(panel);
    (focusable[0] ?? panel).focus();

    function onDoc(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) closePanel();
    }

    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        closePanel();
        return;
      }
      if (e.key !== "Tab" || !panelRef.current) return;
      const nodes = getFocusable(panelRef.current);
      if (nodes.length === 0) {
        e.preventDefault();
        panelRef.current.focus();
        return;
      }
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey && (active === first || !panelRef.current.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !panelRef.current.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("mousedown", onDoc);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, closePanel]);

  async function markRead(item: OfficeNotification) {
    if (item.unread) {
      try {
        await api(`/api/v1/notifications/${item.id}/read`, { method: "POST" });
        setItems((prev) =>
          prev.map((r) =>
            r.id === item.id ? { ...r, unread: false, read_at: new Date().toISOString() } : r,
          ),
        );
        setCount((c) => {
          const next = Math.max(0, c - 1);
          announcedCountRef.current = next;
          return next;
        });
        setLiveMessage("Уведомление прочитано");
        window.dispatchEvent(new Event("office:messages-changed"));
      } catch {
        /* ignore */
      }
    }
    if (item.entity_url) {
      closePanel();
      if (item.entity_url.startsWith("http")) {
        window.open(item.entity_url, "_blank", "noopener,noreferrer");
      } else {
        router.push(item.entity_url);
      }
    }
  }

  async function markAll() {
    try {
      await api("/api/v1/notifications/read-all", { method: "POST" });
      setItems((prev) =>
        prev.map((r) => ({ ...r, unread: false, read_at: r.read_at || new Date().toISOString() })),
      );
      setCount(0);
      announcedCountRef.current = 0;
      setLiveMessage("Все уведомления прочитаны");
      window.dispatchEvent(new Event("office:messages-changed"));
    } catch {
      /* ignore */
    }
  }

  function dismissReminder(id: string) {
    setReminders((prev) => prev.filter((row) => row.id !== id));
  }

  const label = count > 0 ? `Уведомления, непрочитанных: ${count}` : "Уведомления";

  return (
    <div className={`notif${open ? " is-open" : ""}`} ref={rootRef}>
      <span id={liveId} className="visually-hidden" aria-live="polite" aria-atomic="true">
        {liveMessage}
      </span>
      <button
        ref={triggerRef}
        type="button"
        className="notif__btn"
        aria-label={label}
        aria-expanded={open}
        aria-controls={panelId}
        aria-describedby={liveId}
        onClick={() => {
          if (open) closePanel();
          else setOpen(true);
        }}
      >
        <span className="notif__icon" aria-hidden>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
            <path
              d="M12 3a5.5 5.5 0 0 0-5.5 5.5v2.1c0 .7-.2 1.4-.6 2L4.6 15a1.2 1.2 0 0 0 1 1.9h12.8a1.2 1.2 0 0 0 1-1.9l-1.3-2.4c-.4-.6-.6-1.3-.6-2V8.5A5.5 5.5 0 0 0 12 3Z"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
            <path
              d="M9.5 18.5a2.5 2.5 0 0 0 5 0"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
        </span>
        {count > 0 ? (
          <span className="notif__badge" aria-hidden>
            {count > 99 ? "99+" : count}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          ref={panelRef}
          id={panelId}
          className="notif__panel"
          role="dialog"
          aria-modal="true"
          aria-label="Уведомления"
          aria-busy={loading}
          tabIndex={-1}
        >
          <div className="notif__head">
            <span className="notif__title" id={`${panelId}-title`}>
              Уведомления
            </span>
            {count > 0 ? (
              <button type="button" className="btn btn-ghost notif__all" onClick={() => void markAll()}>
                Отметить все как прочитанные
              </button>
            ) : null}
          </div>
          <div className="notif__list">
            {loading && items.length === 0 ? (
              <p className="notif__empty">Загрузка…</p>
            ) : items.length === 0 ? (
              <p className="notif__empty">Пока пусто</p>
            ) : (
              items.map((item) => {
                const hasLink = Boolean(item.entity_url);
                const actionHint = hasLink
                  ? item.unread
                    ? "Открыть и отметить прочитанным"
                    : "Открыть"
                  : item.unread
                    ? "Отметить прочитанным"
                    : undefined;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`notif__item${item.unread ? " is-unread" : ""}${item.priority === "high" ? " is-high" : ""}${hasLink ? " has-link" : ""}`}
                    aria-label={
                      actionHint
                        ? `${item.title || item.source || "Уведомление"}. ${actionHint}`
                        : undefined
                    }
                    onClick={() => void markRead(item)}
                  >
                    <span className="notif__item-main">
                      <span className="notif__item-title">
                        {item.title || item.source || "Уведомление"}
                      </span>
                      <span className="notif__item-body">{item.body}</span>
                      <span className="notif__item-meta">{formatWhen(item.created_at)}</span>
                    </span>
                    {hasLink ? (
                      <span className="notif__item-chevron" aria-hidden>
                        ›
                      </span>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : null}
      {reminders.length > 0 ? (
        <div className="remind-pop" role="dialog" aria-label="Напоминание">
          <div className="remind-pop__title">Напоминание</div>
          {reminders.map((item) => (
            <div className="remind-pop__item" key={item.id}>
              <p>{item.body}</p>
              <div className="remind-pop__actions">
                {item.entity_url ? (
                  <button type="button" className="btn btn-primary" onClick={() => void markRead(item).then(() => dismissReminder(item.id))}>
                    Открыть сделку
                  </button>
                ) : null}
                <button type="button" className="btn btn-ghost" onClick={() => dismissReminder(item.id)}>
                  Позже
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
