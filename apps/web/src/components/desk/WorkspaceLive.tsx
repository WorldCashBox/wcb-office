"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { API_URL, api, loadSession } from "@/lib/desk/api";

type DeskDoc = { url: string; name: string };
type DeskMessage = { role: "user" | "assistant"; content: string; document?: DeskDoc | null };
type DeskThread = { id: string; title: string; messages: DeskMessage[]; updated_at: string };

export function WorkspaceLive({ visible }: { visible: boolean }) {
  const [threads, setThreads] = useState<DeskThread[]>([]);
  const [activeId, setActiveId] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const draft = useRef(false);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    api<DeskThread[]>("/api/v1/desk/workspace/threads")
      .then((rows) => {
        if (cancelled) return;
        setThreads((current) => {
          const merged = new Map(current.map((row) => [row.id, row]));
          for (const row of rows) {
            const local = merged.get(row.id);
            if (!local || (row.messages?.length || 0) >= (local.messages?.length || 0)) merged.set(row.id, row);
          }
          const pending = current.filter((row) => row.messages.length > 0 && !rows.some((saved) => saved.id === row.id));
          return [...rows.map((row) => merged.get(row.id) || row), ...pending];
        });
        setActiveId((current) => (draft.current ? "" : current || rows.find((row) => row.messages?.length)?.id || ""));
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [visible]);

  const history = threads.filter((row) => row.messages.length > 0);
  const active = threads.find((row) => row.id === activeId) || null;

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [active?.messages.length, busy, visible]);

  function createThread() {
    draft.current = true;
    setActiveId("");
    setText("");
    setError("");
  }

  async function removeThread(id: string) {
    if (busy) return;
    if (!window.confirm("Удалить этот диалог?")) return;
    setError("");
    try {
      await api(`/api/v1/desk/workspace/threads/${id}`, { method: "DELETE" });
      setThreads((list) => list.filter((row) => row.id !== id));
      if (activeId === id) {
        draft.current = true;
        setActiveId("");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function onAsk(e: FormEvent) {
    e.preventDefault();
    const question = text.trim();
    if (!question || busy) return;
    setBusy(true);
    setError("");
    setText("");
    let threadId = activeId;
    try {
      if (!threadId) {
        const created = await api<DeskThread>("/api/v1/desk/workspace/threads", { method: "POST" });
        threadId = created.id;
        setThreads((list) => [
          { ...created, title: question.slice(0, 80), messages: [{ role: "user", content: question }] },
          ...list.filter((item) => item.id !== created.id),
        ]);
        draft.current = false;
        setActiveId(created.id);
      } else {
        setThreads((list) =>
          list.map((row) =>
            row.id === threadId
              ? {
                  ...row,
                  title: row.title === "Новый диалог" ? question.slice(0, 80) : row.title,
                  messages: [...row.messages, { role: "user", content: question }],
                }
              : row,
          ),
        );
      }
      const saved = await api<DeskThread>(`/api/v1/desk/workspace/threads/${threadId}/ask`, {
        method: "POST",
        body: JSON.stringify({ message: question }),
      });
      setThreads((list) => [saved, ...list.filter((row) => row.id !== saved.id)]);
      setActiveId(saved.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setText(question);
    } finally {
      setBusy(false);
    }
  }

  async function download(doc: DeskDoc) {
    const session = loadSession();
    const res = await fetch(`${API_URL}${doc.url}`, {
      credentials: "include",
      headers: {
        ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        ...(session?.org_id ? { "X-Org-Id": session.org_id } : {}),
      },
    });
    if (!res.ok) {
      setError("Не удалось открыть документ");
      return;
    }
    const blob = await res.blob();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = doc.name || "otchet.pdf";
    link.click();
    URL.revokeObjectURL(link.href);
  }

  return (
    <section className={visible ? "cabinet-live" : "cabinet-live parked"} aria-hidden={visible ? undefined : true}>
      <aside className="cabinet-side">
        <button className="btn" type="button" onClick={() => void createThread()}>
          Новый диалог
        </button>
        <div className="cabinet-threads">
          {history.map((row) => (
            <div key={row.id} className={row.id === activeId ? "cabinet-thread on" : "cabinet-thread"}>
              <button
                type="button"
                className="cabinet-thread-open"
                onClick={() => {
                  draft.current = false;
                  setActiveId(row.id);
                }}
              >
                <span className="cabinet-thread-title">{row.title || "Новый диалог"}</span>
              </button>
              <button
                type="button"
                className="cabinet-thread-delete"
                aria-label="Удалить диалог"
                disabled={busy}
                onClick={() => void removeThread(row.id)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      </aside>
      <div className="cabinet-main">
        <header className="cabinet-head">
          <h1>Кабинет</h1>
          {active && (
            <button className="btn secondary" type="button" disabled={busy} onClick={() => void removeThread(active.id)}>
              Удалить
            </button>
          )}
        </header>
        {error && <p className="error">{error}</p>}
        <div className="cabinet-log" ref={scroller}>
          {(active?.messages || []).map((message, index) => (
            <div key={index} className={`bubble ${message.role === "user" ? "operator" : "assistant"}`}>
              <div className="cabinet-who">{message.role === "user" ? "Вы" : "Аналитик"}</div>
              <div className="cabinet-text">{message.content}</div>
              {message.document?.url && (
                <button className="btn secondary" type="button" onClick={() => void download(message.document as DeskDoc)}>
                  Документ
                </button>
              )}
            </div>
          ))}
          {busy && <div className="bubble typing">Печатает…</div>}
        </div>
        <form className="cabinet-form" onSubmit={(e) => void onAsk(e)}>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Сообщение…"
            disabled={busy}
          />
          <button className="btn" type="submit" disabled={busy || !text.trim()}>
            {busy ? "Думает…" : "Спросить"}
          </button>
        </form>
      </div>
    </section>
  );
}
