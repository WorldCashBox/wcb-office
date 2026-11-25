"use client";

import { ChangeEvent, FormEvent, KeyboardEvent, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Shell, MESSAGES_CHANGED_EVENT } from "@/components/Shell";
import { ChatMembersDialog, CreateGroupDialog } from "@/components/ChatRoomDialogs";
import { IconBoard, IconPeople } from "@/components/NavIcons";
import { api, User } from "@/lib/api";
import {
  chipName,
  ChatContact,
  ChatMessage,
  ChatRoom,
  ChatRoomKind,
  ChatThread,
  contactInitials,
  fileUrl,
  formatSize,
  formatWhen,
  memberLabel,
  roomId,
  roomTarget,
  roomsPath,
  threadPath,
} from "@/lib/messages";

const CONTACTS_POLL_MS = 5_000;
const THREAD_POLL_MS = 3_000;
const ROOM_PAGE_SIZE = 50;
const CHAT_TABS = [
  { id: "direct", label: "Личные" },
  { id: "department", label: "Отделы" },
  { id: "group", label: "Группы" },
] as const;
type ChatTab = "direct" | ChatRoomKind;

function notifyChanged() {
  window.dispatchEvent(new Event(MESSAGES_CHANGED_EVENT));
}

function MessageBubble({ m, showAuthor }: { m: ChatMessage; showAuthor: boolean }) {
  const cls = `chat-msg${m.mine ? " chat-msg--mine" : ""}${m.kind === "task_event" ? " chat-msg--task" : ""}`;
  return (
    <div className={cls}>
      <div className="chat-msg__bubble">
        {showAuthor && !m.mine && m.author_name && <div className="chat-msg__author">{m.author_name}</div>}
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
  const params = useSearchParams();
  const peer = params.get("peer");
  const requestedRoom = params.get("room");
  const initialTarget = requestedRoom ? roomTarget(requestedRoom) : peer;
  const [me, setMe] = useState<User | null>(null);
  const [contacts, setContacts] = useState<ChatContact[]>([]);
  const [contactsLoaded, setContactsLoaded] = useState(false);
  const [rooms, setRooms] = useState<ChatRoom[]>([]);
  const [roomsLoaded, setRoomsLoaded] = useState(false);
  const [roomsError, setRoomsError] = useState("");
  const [tab, setTab] = useState<ChatTab>(requestedRoom ? "group" : "direct");
  const [activeId, setActiveId] = useState<string | null>(initialTarget);
  const [createOpen, setCreateOpen] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [hasOlder, setHasOlder] = useState(false);
  const [olderLoading, setOlderLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);

  const activeRef = useRef<string | null>(initialTarget);
  const threadVersion = useRef(0);
  const roomsLoadVersion = useRef(0);
  const cursor = useRef<ChatMessage | null>(null);
  const pendingReceipt = useRef<string | null>(null);
  const initialLoading = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cancelRecRef = useRef(false);
  const recTimerRef = useRef<number | null>(null);

  const choose = useCallback((target: string | null) => {
    if (target === activeRef.current) return;
    activeRef.current = target;
    threadVersion.current++;
    cursor.current = null;
    pendingReceipt.current = null;
    setMessages([]);
    setText("");
    setHasOlder(false);
    setOlderLoading(false);
    setMembersOpen(false);
    setError("");
    setActiveId(target);
  }, []);

  useEffect(() => {
    if (requestedRoom) {
      setTab("group");
      choose(roomTarget(requestedRoom));
    } else if (peer) {
      setTab("direct");
      choose(peer);
    }
  }, [choose, peer, requestedRoom]);

  const markRead = useCallback(async (target: string, through: string) => {
    const version = threadVersion.current;
    const path = threadPath(target) + "/read";
    const id = roomId(target);
    pendingReceipt.current = through;
    try {
      if (id) {
        await api(path, { method: "POST", body: JSON.stringify({ through }) });
        if (threadVersion.current === version) setRooms((prev) => prev.map((c) => c.id === id ? { ...c, unread: 0 } : c));
      } else {
        await api(path + "?through=" + encodeURIComponent(through), { method: "POST" });
        if (threadVersion.current === version) setContacts((prev) => prev.map((c) => c.user_id === target ? { ...c, unread: 0 } : c));
      }
      if (threadVersion.current === version && pendingReceipt.current === through) pendingReceipt.current = null;
      notifyChanged();
    } catch {
      /* next poll retries */
    }
  }, []);

  const loadContacts = useCallback(async () => {
    try {
      const list = await api<ChatContact[]>(roomsPath + "/contacts");
      // The open thread is read in real time; don't flash its badge between polls.
      setContacts(list.map((c) => (c.user_id === activeRef.current ? { ...c, unread: 0 } : c)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить контакты");
    } finally {
      setContactsLoaded(true);
    }
  }, []);

  const loadRooms = useCallback(async () => {
    const version = ++roomsLoadVersion.current;
    try {
      const list = await api<ChatRoom[]>(roomsPath + "/rooms");
      if (roomsLoadVersion.current !== version) return;
      const current = roomId(activeRef.current);
      setRooms(list.map((room) => room.id === current ? { ...room, unread: 0 } : room));
      setRoomsError("");
    } catch {
      if (roomsLoadVersion.current === version) setRoomsError("Не удалось загрузить группы и отделы");
    } finally {
      if (roomsLoadVersion.current === version) setRoomsLoaded(true);
    }
  }, []);

  useEffect(() => {
    api<User>("/api/v1/auth/me")
      .then(setMe)
      .catch(() => undefined);
    void loadContacts();
    void loadRooms();
    const t = window.setInterval(() => {
      if (!document.hidden) {
        void loadContacts();
        void loadRooms();
      }
    }, CONTACTS_POLL_MS);
    return () => window.clearInterval(t);
  }, [loadContacts, loadRooms]);

  const activeRoom = rooms.find((room) => room.id === roomId(activeId));
  const tabRooms = rooms.filter((room) => room.kind === tab);
  useEffect(() => {
    if (activeRoom && activeRoom.kind !== tab) setTab(activeRoom.kind);
    if (activeId) return;
    if (tab === "direct") {
      const first = contacts.find((contact) => contact.unread > 0) ?? contacts[0];
      if (first) choose(first.user_id);
    } else {
      const matching = rooms.filter((room) => room.kind === tab);
      const first = matching.find((room) => room.unread > 0) ?? matching[0];
      if (first) choose(roomTarget(first.id));
    }
  }, [activeId, activeRoom, tab, contacts, rooms, choose]);

  // Open a thread: full load, then mark as read.
  useEffect(() => {
    if (!activeId) return;
    let cancelled = false;
    const version = threadVersion.current;
    setMessages([]);
    setError("");
    setThreadLoading(true);
    initialLoading.current = true;
    stickRef.current = true;
    api<ChatThread>(threadPath(activeId))
      .then((t) => {
        if (cancelled || threadVersion.current !== version) return;
        setMessages(t.messages);
        const last = t.messages[t.messages.length - 1];
        cursor.current = last ?? null;
        setHasOlder(Boolean(roomId(activeId)) && t.messages.length === ROOM_PAGE_SIZE);
        if (last) void markRead(activeId, last.id);
      })
      .catch((e) => {
        if (!cancelled && threadVersion.current === version) setError(e instanceof Error ? e.message : "Ошибка загрузки");
      })
      .finally(() => {
        if (!cancelled && threadVersion.current === version) {
          initialLoading.current = false;
          setThreadLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeId, markRead]);

  // Poll for new messages in the open thread.
  useEffect(() => {
    if (!activeId) return;
    const version = threadVersion.current;
    let inFlight = false;
    const t = window.setInterval(async () => {
      if (document.hidden || inFlight || initialLoading.current || threadVersion.current !== version) return;
      inFlight = true;
      const id = roomId(activeId);
      const last = cursor.current;
      const qs = last ? "?after=" + encodeURIComponent(id ? last.id : last.created_at) : "";
      try {
        const t2 = await api<ChatThread>(threadPath(activeId) + qs, {
          skipAuthRedirect: true,
        });
        if (threadVersion.current !== version) return;
        const latest = t2.messages.at(-1);
        if (latest) cursor.current = latest;
        setMessages((prev) => {
          const seen = new Set(prev.map((m) => m.id));
          const fresh = t2.messages.filter((m) => !seen.has(m.id));
          if (!fresh.length) return prev;
          const combined = [...prev, ...fresh];
          return id ? combined.sort((a, b) => a.created_at.localeCompare(b.created_at)) : combined;
        });
        if (latest && t2.messages.some((m) => !m.mine)) void markRead(activeId, latest.id);
        else if (pendingReceipt.current) void markRead(activeId, pendingReceipt.current);
      } catch (err) {
        if (id && threadVersion.current === version && err instanceof Error && err.message === "Чат недоступен") {
          setMessages([]);
          setText("");
          setMembersOpen(false);
          setRooms((prev) => prev.filter((room) => room.id !== id));
          setError(err.message);
        }
      } finally {
        inFlight = false;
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
    void loadRooms();
  }

  async function loadOlder() {
    const first = messages[0];
    if (!activeId || !first || olderLoading) return;
    const version = threadVersion.current;
    setOlderLoading(true);
    setError("");
    try {
      const older = await api<ChatThread>(threadPath(activeId) + "?before=" + encodeURIComponent(first.id));
      if (threadVersion.current !== version) return;
      stickRef.current = false;
      setMessages((prev) => [...older.messages, ...prev]);
      setHasOlder(older.messages.length === ROOM_PAGE_SIZE);
    } catch (err) {
      if (threadVersion.current === version) setError(err instanceof Error ? err.message : "Не удалось загрузить историю");
    } finally {
      if (threadVersion.current === version) setOlderLoading(false);
    }
  }

  async function sendText(e?: FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if (!body || !activeId || sending || initialLoading.current) return;
    const version = threadVersion.current;
    setSending(true);
    setError("");
    try {
      const msg = await api<ChatMessage>(threadPath(activeId), {
        method: "POST",
        body: JSON.stringify({ body }),
      });
      if (threadVersion.current === version) {
        setText((value) => value.trim() === body ? "" : value);
        appendSent(msg);
      }
    } catch (err) {
      if (threadVersion.current === version) setError(err instanceof Error ? err.message : "Не удалось отправить");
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

  async function sendFile(file: Blob, name: string, kind: "file" | "voice", target = activeRef.current) {
    if (!target || activeRef.current !== target || initialLoading.current) return;
    const version = threadVersion.current;
    setSending(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file, name);
      form.append("kind", kind);
      const msg = await api<ChatMessage>(threadPath(target) + "/files", {
        method: "POST",
        body: form,
      });
      if (threadVersion.current === version) appendSent(msg);
    } catch (err) {
      if (threadVersion.current === version) setError(err instanceof Error ? err.message : "Не удалось отправить файл");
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
    const target = activeRef.current;
    const version = threadVersion.current;
    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (threadVersion.current !== version || recorderRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      cancelRecRef.current = false;
      const chunks: Blob[] = [];
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (streamRef.current === stream) streamRef.current = null;
        const type = recorder.mimeType || "audio/webm";
        const blob = new Blob(chunks, { type });
        if (!cancelRecRef.current && threadVersion.current === version && blob.size > 0) {
          void sendFile(blob, `voice.${type.includes("mp4") ? "m4a" : "webm"}`, "voice", target);
        }
      };
      recorder.start();
      recorderRef.current = recorder;
      setRecSeconds(0);
      setRecording(true);
      recTimerRef.current = window.setInterval(() => setRecSeconds((s) => s + 1), 1000);
    } catch {
      if (threadVersion.current === version) setError("Нет доступа к микрофону");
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

  const activeContact = contacts.find((c) => c.user_id === activeId);
  const activeName = activeRoom?.title ?? activeContact?.name;
  const tabsError = tab === "direct" ? "" : roomsError;
  const requestedDenied = Boolean(roomId(activeId)) && roomsLoaded && !roomsError && !activeRoom;

  function selectTab(next: ChatTab) {
    if (next === tab && !requestedDenied) return;
    setTab(next);
    if (requestedDenied && next !== "direct") {
      // Access just changed. Select the next room only after refreshing the list.
      setRooms([]);
      setRoomsLoaded(false);
      void loadRooms();
    }
    choose(null);
  }

  function groupCreated(room: ChatRoom) {
    roomsLoadVersion.current++;
    setRooms((prev) => [room, ...prev.filter((item) => item.id !== room.id)]);
    setTab("group");
    choose(roomTarget(room.id));
    setCreateOpen(false);
    void loadRooms();
  }
  const canRecord =
    typeof navigator !== "undefined" &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof MediaRecorder !== "undefined";

  return (
    <Shell userName={me?.name} userModules={me?.modules} userRole={me?.role}>
      <div className="chat">
        <div className="chat__modes">
          <div className="chat__tabs" role="group" aria-label="Типы чатов">
            {CHAT_TABS.map(({ id, label }) => (
              <button type="button" key={id} aria-pressed={tab === id} onClick={() => selectTab(id)}>
                {label}
                {id !== "direct" && rooms.some((room) => room.kind === id && room.unread > 0) && <span className="chat__tab-dot" aria-label="Есть непрочитанные" />}
              </button>
            ))}
          </div>
          <button className="btn" type="button" onClick={() => setCreateOpen(true)}>＋ Создать группу</button>
        </div>
        <div className="chat__people" role="group" aria-label={tab === "direct" ? "Собеседники" : "Чаты"}>
          {tab === "direct" && contacts.map((c) => (
            <button
              key={c.user_id}
              type="button"
              aria-pressed={c.user_id === activeId}
              className={`chat-chip${c.user_id === activeId ? " is-active" : ""}`}
              onClick={() => choose(c.user_id)}
              title={c.last_message?.preview ?? c.name}
            >
              <span className="chat-chip__avatar">{contactInitials(c.name)}</span>
              <span className="chat-chip__name">{chipName(c.name)}</span>
              {c.unread > 0 ? (
                <span className="chat-chip__badge">{c.unread > 99 ? "99+" : c.unread}</span>
              ) : null}
            </button>
          ))}
          {tab !== "direct" && tabRooms.map((room) => (
            <button key={room.id} type="button" aria-pressed={roomTarget(room.id) === activeId}
              className={`chat-chip${roomTarget(room.id) === activeId ? " is-active" : ""}`}
              onClick={() => choose(roomTarget(room.id))} title={room.last_message?.preview ?? room.title}>
              <span className="chat-chip__avatar" aria-hidden>
                {room.kind === "department" ? <IconBoard /> : <IconPeople />}
              </span>
              <span className="chat-chip__name">{room.title}</span>
              {room.unread > 0 && <span className="chat-chip__badge">{room.unread > 99 ? "99+" : room.unread}</span>}
            </button>
          ))}
          {tab === "direct" && contactsLoaded && contacts.length === 0 ? (
            <span className="empty-hint">Пока нет коллег для переписки</span>
          ) : null}
        </div>

        {tabsError && <p className="chat__error" role="alert">{tabsError}</p>}
        {activeName ? (
          <section className="chat__thread" aria-label={activeRoom ? `Чат «${activeName}»` : `Чат с ${activeName}`}>
            <header className="chat__head">
              <div>
                {activeName}
                {activeRoom && <div className="chat__room-kind">
                  {activeRoom.kind === "department" ? "Участники по назначению в отдел" : "Закрытая группа"}
                </div>}
              </div>
              {activeRoom && <button className="btn btn-ghost" type="button" onClick={() => setMembersOpen(true)}>
                <IconPeople aria-hidden /> {memberLabel(activeRoom.member_count)}
              </button>}
            </header>
            <div className="chat__list" ref={listRef} onScroll={onScroll}>
              {hasOlder && <button type="button" className="btn btn-ghost chat__older" disabled={olderLoading}
                onClick={() => void loadOlder()}>{olderLoading ? "Загружаем…" : "Предыдущие сообщения"}</button>}
              {threadLoading ? <p className="empty-hint">Загружаем…</p> : null}
              {!threadLoading && messages.length === 0 ? (
                <p className="empty-hint">Сообщений пока нет. Напишите первым.</p>
              ) : null}
              {messages.map((m) => (
                <MessageBubble key={m.id} m={m} showAuthor={Boolean(activeRoom)} />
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
                  disabled={sending || threadLoading}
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
                    disabled={sending || threadLoading}
                    aria-label="Записать голосовое"
                    title="Записать голосовое"
                  >
                    🎤
                  </button>
                ) : (
                  <button type="submit" className="btn" disabled={sending || threadLoading || !text.trim()}>
                    Отправить
                  </button>
                )}
              </form>
            )}
          </section>
        ) : error || requestedDenied ? (
          <p className="chat__error" role="alert">{error || "Чат недоступен"}</p>
        ) : tab !== "direct" && roomsLoaded && !tabsError ? (
          <p className="empty-hint">{tab === "group" ? "У вас пока нет групповых чатов" : "Вы пока не назначены ни в один отдел"}</p>
        ) : contactsLoaded && (tab === "direct" || tabsError) ? null : (
          <p className="empty-hint">Загружаем…</p>
        )}
        {createOpen && <CreateGroupDialog colleagues={contacts} onClose={() => setCreateOpen(false)} onCreate={groupCreated} />}
        {membersOpen && activeRoom && <ChatMembersDialog key={activeRoom.id} room={activeRoom} colleagues={contacts}
          onClose={() => setMembersOpen(false)} onChange={() => void loadRooms()} onLeave={() => {
            roomsLoadVersion.current++;
            setRooms((prev) => prev.filter((room) => room.id !== activeRoom.id));
            choose(null);
            void loadRooms();
            notifyChanged();
          }} />}
      </div>
    </Shell>
  );
}
