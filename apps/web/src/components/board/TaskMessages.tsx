"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import type { ChatMember, ChatMessage, ChatThread } from "@/lib/messages";
import { fileUrl, formatSize, formatWhen } from "@/lib/messages";
import { tasksFetch } from "@/lib/tasks/api";
import { MESSAGES_CHANGED_EVENT } from "@/components/Shell";
import { useBoard } from "./BoardProvider";

export function TaskMessages({ cardId, active }: { cardId: string; active: boolean }) {
  const [room, setRoom] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [members, setMembers] = useState<ChatMember[]>([]);
  const [body, setBody] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [visible, setVisible] = useState(true);
  const endRef = useRef<HTMLSpanElement>(null);
  const acknowledged = useRef<string | null>(null);
  const initialized = useRef(false);
  const loadVersion = useRef(0);
  const { board, myBoardUserId } = useBoard();

  const load = useCallback(async () => {
    if (document.hidden) return;
    const version = ++loadVersion.current;
    try {
      const found = await api<{ id: string | null }>(`/api/v1/messages/task-room/${encodeURIComponent(cardId)}`);
      if (version !== loadVersion.current) return;
      if (!found.id) {
        setRoom(null);
        setMessages([]);
        setMembers([]);
        setHasOlder(false);
        initialized.current = false;
        acknowledged.current = null;
        setError("");
        return;
      }
      const [thread, roster] = await Promise.all([
        api<ChatThread>(`/api/v1/messages/rooms/${found.id}`),
        api<ChatMember[]>(`/api/v1/messages/rooms/${found.id}/members`),
      ]);
      if (version !== loadVersion.current) return;
      setRoom(found.id);
      setMembers(roster);
      setMessages((previous) => {
        const latest = new Set(thread.messages.map((message) => message.id));
        return [...previous.filter((message) => !latest.has(message.id)), ...thread.messages];
      });
      if (!initialized.current) {
        setHasOlder(thread.messages.length >= 50);
        initialized.current = true;
      }
      setError("");
    } catch {
      if (version !== loadVersion.current) return;
      setRoom(null);
      setMessages([]);
      setMembers([]);
      setHasOlder(false);
      initialized.current = false;
      acknowledged.current = null;
      setError("Переписка по задаче недоступна");
    }
  }, [cardId]);

  useEffect(() => {
    if (!active) return;
    const onVisibility = () => { setVisible(!document.hidden); if (!document.hidden) void load(); };
    document.addEventListener("visibilitychange", onVisibility);
    void load();
    const timer = window.setInterval(() => void load(), 5000);
    return () => { ++loadVersion.current; window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisibility); };
  }, [active, load]);

  useEffect(() => {
    const end = endRef.current;
    const last = messages.at(-1);
    if (!active || !visible || !room || !end || !last || acknowledged.current === last.id) return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting) || document.hidden) return;
      acknowledged.current = last.id;
      void api(`/api/v1/messages/rooms/${room}/read`, {
        method: "POST", body: JSON.stringify({ through: last.id }),
      }).then(() => window.dispatchEvent(new Event(MESSAGES_CHANGED_EVENT))).catch(() => {
        if (acknowledged.current === last.id) acknowledged.current = null;
      });
    }, { threshold: 1 });
    observer.observe(end);
    return () => observer.disconnect();
  }, [active, visible, room, messages]);

  async function loadOlder() {
    if (!room || !messages.length || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const older = await api<ChatThread>(`/api/v1/messages/rooms/${room}?before=${encodeURIComponent(messages[0].id)}`);
      setMessages((previous) => {
        const current = new Set(previous.map((message) => message.id));
        return [...older.messages.filter((message) => !current.has(message.id)), ...previous];
      });
      setHasOlder(older.messages.length >= 50);
    } catch {
      setError("Не удалось загрузить предыдущие сообщения");
    } finally {
      setLoadingOlder(false);
    }
  }

  async function send() {
    if (!room || !body.trim() || sending) return;
    setSending(true);
    try {
      await api(`/api/v1/messages/rooms/${room}`, { method: "POST", body: JSON.stringify({ body: body.trim() }) });
      setBody("");
      await load();
    } catch {
      setError("Не удалось отправить сообщение");
    } finally {
      setSending(false);
    }
  }

  async function invite() {
    if (!recipient || sending) return;
    setSending(true);
    try {
      const response = await tasksFetch(`cards/${encodeURIComponent(cardId)}/message-room`, {
        method: "POST", body: JSON.stringify({ userId: recipient }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.error || "Не удалось добавить участника");
      }
      setRecipient("");
      await load();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Не удалось добавить участника");
    } finally {
      setSending(false);
    }
  }

  return <section className="board-comments" aria-label="Переписка по задаче">
    {room && <>
      <Link href={`/messages?room=${encodeURIComponent(room)}`}>Открыть переписку</Link>
      <p className="muted">Участники: {members.map((member) => member.name).join(", ")}</p>
    </>}
    {error && <p className="muted" role="status">{error}</p>}
    {!room && !error && <p className="muted">Выберите коллегу, чтобы начать переписку.</p>}
    <div className="board-comments__compose">
      <label htmlFor={`task-recipient-${cardId}`}>Добавить участника</label>
      <select id={`task-recipient-${cardId}`} className="input" value={recipient} onChange={(e) => setRecipient(e.target.value)}>
        <option value="">Выберите коллегу</option>
        {board.users.filter((user) => user.email && user.id !== myBoardUserId &&
          !members.some((member) => member.user_id === user.id)).map((user) =>
          <option key={user.id} value={user.id}>{user.name}</option>)}
      </select>
      <button type="button" className="btn" disabled={!recipient || sending} onClick={() => void invite()}>Добавить</button>
    </div>
    {room && <>
      {hasOlder && <button type="button" className="btn" disabled={loadingOlder} onClick={() => void loadOlder()}>
        {loadingOlder ? "Загрузка…" : "Предыдущие сообщения"}
      </button>}
      <ul className="board-comments__list">
        {messages.map((message) => <li className="board-comments__item" key={message.id}>
          <div><div className="board-comments__meta"><strong>{message.author_name ?? "Система"}</strong>
            <span className="muted">{formatWhen(message.created_at)}</span></div>
            {message.file && (message.kind === "voice" ?
              <audio controls preload="none" src={fileUrl(message.file.id)} /> :
              <a href={fileUrl(message.file.id)} target="_blank" rel="noreferrer">{message.file.name} ({formatSize(message.file.size)})</a>)}
            <p className="board-comments__body">{message.body}</p></div>
        </li>)}
      </ul>
      <span ref={endRef} aria-hidden="true" style={{ display: "block", height: 1 }} />
      <div className="board-comments__compose">
        <textarea className="input" rows={2} aria-label="Сообщение" placeholder="Написать сообщение…"
          value={body} onChange={(event) => setBody(event.target.value)} />
        <button type="button" className="btn btn-primary" disabled={!body.trim() || sending} onClick={() => void send()}>
          Отправить
        </button>
      </div>
    </>}
  </section>;
}
