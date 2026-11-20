"use client";

import { ChangeEvent, FormEvent, KeyboardEvent, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Shell, MESSAGES_CHANGED_EVENT } from "@/components/Shell";
import { api, User } from "@/lib/api";
import {
  chipName,
  ChatContact,
  ChatMessage,
  ChatThread,
  contactInitials,
  fileUrl,
  formatSize,
  formatWhen,
} from "@/lib/messages";

const CONTACTS_POLL_MS = 5_000;
const THREAD_POLL_MS = 3_000;

function notifyChanged() {
  window.dispatchEvent(new Event(MESSAGES_CHANGED_EVENT));
}

function MessageBubble({ m }: { m: ChatMessage }) {
  const cls = `chat-msg${m.mine ? " chat-msg--mine" : ""}${m.kind === "task_event" ? " chat-msg--task" : ""}`;
  return (
    <div className={cls}>
      <div className="chat-msg__bubble">
        {m.kind === "task_event" ? <div className="chat-msg__label">Задача</div> : null}
        {m.kind === "voice" && m.file ? (
          // eslint-disable-next-line jsx-a11y/media-has-caption
          <audio className="chat-msg__audio" controls preload="none" src={fileUrl(m.file.id)} />
        ) : null}
        {m.kind === "file" && m.file ? (
          m.file.mime_type.startsWith("image/") ? (
            <a href={fileUrl(m.file.id)} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="chat-msg__image" src={fileUrl(m.file.id)} alt={m.file.name} />
            </a>
          ) : (
            <a className="chat-msg__file" href={fileUrl(m.file.id)} download={m.file.name}>
              <span className="chat-msg__file-name">{m.file.name}</span>
              <span className="chat-msg__file-size">{formatSize(m.file.size)}</span>
            </a>
          )
        ) : null}
        {m.body ? <div className="chat-msg__text">{m.body}</div> : null}
        {m.kind === "task_event" && m.entity_url ? (
          <Link className="btn btn-ghost chat-msg__go" href={m.entity_url}>
            Перейти к задаче
          </Link>
        ) : null}
        <div className="chat-msg__time">{formatWhen(m.created_at)}</div>
      </div>
    </div>
  );
}

export default function MessagesPage() {
  return <Suspense><MessagesInbox /></Suspense>;
}

function MessagesInbox() {
  const peer = useSearchParams().get("peer");
  const [me, setMe] = useState<User | null>(null);
  const [contacts, setContacts] = useState<ChatContact[]>([]);
  const [contactsLoaded, setContactsLoaded] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);

  const activeRef = useRef<string | null>(null);
  const messagesRef = useRef<ChatMessage[]>([]);
  const listRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const cancelRecRef = useRef(false);
  const recTimerRef = useRef<number | null>(null);

  activeRef.current = activeId;
  messagesRef.current = messages;

  useEffect(() => {
    if (peer) setActiveId(peer);
  }, [peer]);

  const markRead = useCallback(async (userId: string, through: string) => {
    try {
      await api(`/api/v1/messages/dm/${userId}/read?through=${encodeURIComponent(through)}`, { method: "POST" });
      setContacts((prev) => prev.map((c) => (c.user_id === userId ? { ...c, unread: 0 } : c)));
      notifyChanged();
    } catch {
      /* next poll retries */
    }
  }, []);

  const loadContacts = useCallback(async () => {
    try {
      const list = await api<ChatContact[]>("/api/v1/messages/contacts");
      // The open thread is read in real time; don't flash its badge between polls.
      setContacts(list.map((c) => (c.user_id === activeRef.current ? { ...c, unread: 0 } : c)));
      setActiveId((cur) => {
        if (cur) return cur;
        return (list.find((c) => c.unread > 0) ?? list[0])?.user_id ?? null;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить контакты");
    } finally {
      setContactsLoaded(true);
    }
  }, []);

  useEffect(() => {
    api<User>("/api/v1/auth/me")
      .then(setMe)
      .catch(() => undefined);
    void loadContacts();
    const t = window.setInterval(() => {
      if (!document.hidden) void loadContacts();
    }, CONTACTS_POLL_MS);
    return () => window.clearInterval(t);
  }, [loadContacts]);

  // Open a thread: full load, then mark as read.
  useEffect(() => {
    if (!activeId) return;
    let cancelled = false;
    setMessages([]);
    setError("");
    setThreadLoading(true);
    stickRef.current = true;
    api<ChatThread>(`/api/v1/messages/dm/${activeId}`)
      .then((t) => {
        if (cancelled) return;
        setMessages(t.messages);
        const last = t.messages[t.messages.length - 1];
        if (last) void markRead(activeId, last.id);
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : "Ошибка загрузки"))
      .finally(() => !cancelled && setThreadLoading(false));
    return () => {
      cancelled = true;
    };
  }, [activeId, markRead]);

  // Poll for new messages in the open thread.
  useEffect(() => {
    if (!activeId) return;
    const t = window.setInterval(async () => {
      if (document.hidden) return;
      const userId = activeRef.current;
      if (!userId) return;
      const last = messagesRef.current[messagesRef.current.length - 1];
      const qs = last ? `?after=${encodeURIComponent(last.created_at)}` : "";
      try {
        const t2 = await api<ChatThread>(`/api/v1/messages/dm/${userId}${qs}`, {
          skipAuthRedirect: true,
        });
        if (activeRef.current !== userId || t2.messages.length === 0) return;
        setMessages((prev) => {
          const seen = new Set(prev.map((m) => m.id));
          const fresh = t2.messages.filter((m) => !seen.has(m.id));
          return fresh.length ? [...prev, ...fresh] : prev;
        });
        if (t2.messages.some((m) => !m.mine)) void markRead(userId, t2.messages[t2.messages.length - 1].id);
      } catch {
        /* transient */
      }
    }, THREAD_POLL_MS);
    return () => window.clearInterval(t);
  }, [activeId, markRead]);

  // Keep the view pinned to the newest message unless the user scrolled up.
  useEffect(() => {
    const el = listRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages, threadLoading]);

  function onScroll() {
    const el = listRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }

  function appendSent(msg: ChatMessage) {
    stickRef.current = true;
    setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
    notifyChanged();
    void loadContacts();
  }

  async function sendText(e?: FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if (!body || !activeId || sending) return;
    setSending(true);
    setError("");
    try {
      const msg = await api<ChatMessage>(`/api/v1/messages/dm/${activeId}`, {
        method: "POST",
        body: JSON.stringify({ body }),
      });
      setText("");
      appendSent(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось отправить");
    } finally {
      setSending(false);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void sendText();
    }
  }

  async function sendFile(file: Blob, name: string, kind: "file" | "voice") {
    const target = activeRef.current;
    if (!target) return;
    setSending(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file, name);
      form.append("kind", kind);
      const msg = await api<ChatMessage>(`/api/v1/messages/dm/${target}/files`, {
        method: "POST",
        body: form,
      });
      if (activeRef.current === target) appendSent(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось отправить файл");
    } finally {
      setSending(false);
    }
  }

  function onPickFile(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (f) void sendFile(f, f.name, "file");
  }

  function stopTimer() {
    if (recTimerRef.current !== null) window.clearInterval(recTimerRef.current);
    recTimerRef.current = null;
  }

  async function startRecording() {
    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      cancelRecRef.current = false;
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        streamRef.current?.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        const type = recorder.mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type });
        chunksRef.current = [];
        if (!cancelRecRef.current && blob.size > 0) {
          void sendFile(blob, `voice.${type.includes("mp4") ? "m4a" : "webm"}`, "voice");
        }
      };
      recorder.start();
      recorderRef.current = recorder;
      setRecSeconds(0);
      setRecording(true);
      recTimerRef.current = window.setInterval(() => setRecSeconds((s) => s + 1), 1000);
    } catch {
      setError("Нет доступа к микрофону");
    }
  }

  function finishRecording(cancel: boolean) {
    cancelRecRef.current = cancel;
    stopTimer();
    recorderRef.current?.stop();
    recorderRef.current = null;
    setRecording(false);
  }

  // Switching person mid-recording discards the clip rather than sending it to the wrong chat.
  useEffect(() => {
    if (recorderRef.current) finishRecording(true);
  }, [activeId]);

  useEffect(
    () => () => {
      cancelRecRef.current = true;
      stopTimer();
      if (recorderRef.current?.state === "recording") recorderRef.current.stop();
      streamRef.current?.getTracks().forEach((t) => t.stop());
    },
    [],
  );

  const active = contacts.find((c) => c.user_id === activeId) ?? null;
  const canRecord =
    typeof navigator !== "undefined" &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof MediaRecorder !== "undefined";

  return (
    <Shell userName={me?.name} userModules={me?.modules} userRole={me?.role}>
      <div className="chat">
        <div className="chat__people" role="tablist" aria-label="Собеседники">
          {contacts.map((c) => (
            <button
              key={c.user_id}
              type="button"
              role="tab"
              aria-selected={c.user_id === activeId}
              className={`chat-chip${c.user_id === activeId ? " is-active" : ""}`}
              onClick={() => setActiveId(c.user_id)}
              title={c.last_message?.preview ?? c.name}
            >
              <span className="chat-chip__avatar">{contactInitials(c.name)}</span>
              <span className="chat-chip__name">{chipName(c.name)}</span>
              {c.unread > 0 ? (
                <span className="chat-chip__badge">{c.unread > 99 ? "99+" : c.unread}</span>
              ) : null}
            </button>
          ))}
          {contactsLoaded && contacts.length === 0 ? (
            <span className="empty-hint">Пока нет коллег для переписки</span>
          ) : null}
        </div>

        {active ? (
          <section className="chat__thread" aria-label={`Чат с ${active.name}`}>
            <header className="chat__head">{active.name}</header>
            <div className="chat__list" ref={listRef} onScroll={onScroll}>
              {threadLoading ? <p className="empty-hint">Загружаем…</p> : null}
              {!threadLoading && messages.length === 0 ? (
                <p className="empty-hint">Сообщений пока нет. Напишите первым.</p>
              ) : null}
              {messages.map((m) => (
                <MessageBubble key={m.id} m={m} />
              ))}
            </div>
            {error ? (
              <p className="chat__error" role="alert">
                {error}
              </p>
            ) : null}
            {recording ? (
              <div className="chat__composer chat__composer--rec">
                <span className="chat__rec-dot" aria-hidden />
                <span>
                  Запись {Math.floor(recSeconds / 60)}:{String(recSeconds % 60).padStart(2, "0")}
                </span>
                <button type="button" className="btn btn-ghost" onClick={() => finishRecording(true)}>
                  Отмена
                </button>
                <button type="button" className="btn" onClick={() => finishRecording(false)}>
                  Отправить
                </button>
              </div>
            ) : (
              <form className="chat__composer" onSubmit={sendText}>
                <input ref={fileInputRef} type="file" hidden onChange={onPickFile} />
                <button
                  type="button"
                  className="chat__icon-btn"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={sending}
                  aria-label="Прикрепить файл"
                  title="Прикрепить файл"
                >
                  📎
                </button>
                <textarea
                  className="chat__input"
                  rows={1}
                  placeholder="Сообщение…"
                  value={text}
                  maxLength={4000}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={onKeyDown}
                />
                {canRecord && !text.trim() ? (
                  <button
                    type="button"
                    className="chat__icon-btn"
                    onClick={() => void startRecording()}
                    disabled={sending}
                    aria-label="Записать голосовое"
                    title="Записать голосовое"
                  >
                    🎤
                  </button>
                ) : (
                  <button type="submit" className="btn" disabled={sending || !text.trim()}>
                    Отправить
                  </button>
                )}
              </form>
            )}
          </section>
        ) : contactsLoaded ? null : (
          <p className="empty-hint">Загружаем…</p>
        )}
      </div>
    </Shell>
  );
}
