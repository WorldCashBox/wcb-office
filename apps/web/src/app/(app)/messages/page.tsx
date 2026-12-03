"use client";

import { ChangeEvent, ClipboardEvent, FormEvent, KeyboardEvent, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import dynamic from "next/dynamic";
import { Shell, MESSAGES_CHANGED_EVENT } from "@/components/Shell";
import { ChatMembersDialog, CreateGroupDialog } from "@/components/ChatRoomDialogs";
import { IconBoard, IconPeople } from "@/components/NavIcons";
import { api, User } from "@/lib/api";
import {
  chipName,
  chatTimestamp,
  ChatContact,
  ChatMessage,
  ChatReply,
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

const EmojiPicker = dynamic(() => import("emoji-picker-react"), { ssr: false });

const CONTACTS_POLL_MS = 5_000;
const THREAD_POLL_MS = 3_000;
const ROOM_PAGE_SIZE = 50;
const MAX_SCREENSHOT_BYTES = 15 * 1024 * 1024;
const SCREENSHOT_EXTENSIONS = new Map([
  ["image/png", "png"], ["image/jpeg", "jpg"], ["image/webp", "webp"],
]);
const CHAT_TABS = [
  { id: "direct", label: "Личные" },
  { id: "department", label: "Отделы" },
  { id: "group", label: "Группы" },
] as const;
type ChatTab = "direct" | ChatRoomKind;

function notifyChanged() {
  window.dispatchEvent(new Event(MESSAGES_CHANGED_EVENT));
}

function filePayload(file: File, kind: "file" | "voice" | "screenshot", body = "", replyToId?: string | null) {
  const form = new FormData();
  form.append("file", file);
  form.append("kind", kind);
  if (body) form.append("body", body);
  if (replyToId) form.append("reply_to_id", replyToId);
  return form;
}

function replyPreview(reply: ChatReply | null | undefined): string {
  if (!reply) return "";
  const text = (reply.body || "").trim();
  if (text) return text;
  if (reply.kind === "voice") return "Голосовое";
  if (reply.kind === "file") return "Файл";
  if (reply.kind === "task_event") return "Задача";
  return "Сообщение";
}

function toReplyDraft(m: ChatMessage): ChatReply {
  return {
    id: m.id,
    author_name: m.author_name,
    body: replyPreview({
      id: m.id,
      author_name: m.author_name,
      body: m.body,
      kind: m.kind,
    }),
    kind: m.kind,
  };
}

function MessageBubble({ m, showAuthor, peerReadAt, selected, onReply, onEdit, onSelect }: {
  m: ChatMessage;
  showAuthor: boolean;
  peerReadAt: number;
  selected: boolean;
  onReply: (m: ChatMessage) => void;
  onEdit: (m: ChatMessage) => void;
  onSelect: (m: ChatMessage) => void;
}) {
  const showReceipt = !showAuthor && m.mine && m.kind !== "task_event";
  const read = showReceipt && chatTimestamp(m.created_at) <= peerReadAt;
  const status = read ? "Прочитано" : "Отправлено";
  const canReply = m.kind !== "task_event";
  const canEdit = m.mine && m.kind === "text" && !!m.body;
  const cls = `chat-msg${m.mine ? " chat-msg--mine" : ""}${m.kind === "task_event" ? " chat-msg--task" : ""}${selected ? " is-selected" : ""}`;
  return (
    <div
      id={`msg-${m.id}`}
      className={cls}
      data-incoming-id={m.mine ? undefined : m.id}
      data-incoming-at={m.mine ? undefined : m.created_at}
      onClick={() => canReply && onSelect(m)}
    >
      <div className="chat-msg__cluster">
        {canReply || canEdit ? (
          <div className="chat-msg__actions">
            {canEdit ? (
              <button
                type="button"
                className="chat-msg__reply-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onEdit(m);
                }}
              >
                Изменить
              </button>
            ) : null}
            {canReply ? (
              <button
                type="button"
                className="chat-msg__reply-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onReply(m);
                }}
              >
                Ответить
              </button>
            ) : null}
          </div>
        ) : null}
        <div className="chat-msg__bubble">
          {showAuthor && !m.mine && m.author_name && <div className="chat-msg__author">{m.author_name}</div>}
          {m.reply_to ? (
            <button
              type="button"
              className="chat-msg__quote"
              onClick={(e) => {
                e.stopPropagation();
                const el = document.getElementById(`msg-${m.reply_to!.id}`);
                el?.scrollIntoView({ behavior: "smooth", block: "center" });
              }}
            >
              <span className="chat-msg__quote-author">{m.reply_to.author_name || "Сообщение"}</span>
              <span className="chat-msg__quote-text">{replyPreview(m.reply_to)}</span>
            </button>
          ) : null}
          {m.kind === "task_event" ? <div className="chat-msg__label">Задача</div> : null}
          {m.kind === "voice" && m.file ? (
            // eslint-disable-next-line jsx-a11y/media-has-caption
            <audio className="chat-msg__audio" controls preload="none" src={fileUrl(m.file.id)} />
          ) : null}
          {m.kind === "file" && m.file ? (
            m.file.mime_type.startsWith("image/") ? (
              <a href={fileUrl(m.file.id)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="chat-msg__image" src={fileUrl(m.file.id)} alt={m.file.name} />
              </a>
            ) : (
              <a className="chat-msg__file" href={fileUrl(m.file.id)} download={m.file.name} onClick={(e) => e.stopPropagation()}>
                <span className="chat-msg__file-name">{m.file.name}</span>
                <span className="chat-msg__file-size">{formatSize(m.file.size)}</span>
              </a>
            )
          ) : null}
          {m.body ? <div className="chat-msg__text">{m.body}</div> : null}
          {m.kind === "task_event" && m.entity_url ? (
            <Link className="btn btn-ghost chat-msg__go" href={m.entity_url} onClick={(e) => e.stopPropagation()}>
              Перейти к задаче
            </Link>
          ) : null}
          <div className="chat-msg__time">
            {formatWhen(m.created_at)}
            {m.edited_at ? <span className="chat-msg__edited"> · изменено</span> : null}
            {showReceipt && (
              <span className={`chat-msg__receipt${read ? " is-read" : ""}`} role="img" aria-label={status} title={status}>
                {read ? "✓✓" : "✓"}
              </span>
            )}
          </div>
        </div>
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
  const [screenshot, setScreenshot] = useState<File | null>(null);
  const [screenshotUrl, setScreenshotUrl] = useState("");
  const [peerReadAt, setPeerReadAt] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [replyTo, setReplyTo] = useState<ChatReply | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [emojiTheme, setEmojiTheme] = useState<"light" | "dark">("light");
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const activeRef = useRef<string | null>(initialTarget);
  const threadVersion = useRef(0);
  const roomsLoadVersion = useRef(0);
  const cursor = useRef<ChatMessage | null>(null);
  const pendingReceipt = useRef<string | null>(null);
  const directReceipt = useRef({ through: 0, inFlight: false });
  const sendingRef = useRef(false);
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
    directReceipt.current = { through: 0, inFlight: false };
    setPeerReadAt(0);
    setMessages([]);
    setText("");
    setScreenshot(null);
    setReplyTo(null);
    setEditingId(null);
    setSelectedId(null);
    setEmojiOpen(false);
    setHasOlder(false);
    setOlderLoading(false);
    setMembersOpen(false);
    setError("");
    setActiveId(target);
  }, []);

  useEffect(() => {
    const theme = document.documentElement.getAttribute("data-theme");
    setEmojiTheme(theme === "dark" ? "dark" : "light");
  }, []);

  useEffect(() => {
    if (!emojiOpen) return;
    const onDoc = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest(".chat__emoji-pop") || target?.closest("[data-emoji-toggle]")) return;
      setEmojiOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [emojiOpen]);

  useEffect(() => {
    if (requestedRoom) {
      setTab("group");
      choose(roomTarget(requestedRoom));
    } else if (peer) {
      setTab("direct");
      choose(peer);
    }
  }, [choose, peer, requestedRoom]);

  useEffect(() => {
    if (!screenshot) {
      setScreenshotUrl("");
      return;
    }
    const url = URL.createObjectURL(screenshot);
    setScreenshotUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [screenshot]);

  const markRead = useCallback(async (target: string, through: string) => {
    const version = threadVersion.current;
    const path = threadPath(target) + "/read";
    const id = roomId(target);
    try {
      if (id) {
        pendingReceipt.current = through;
        await api(path, { method: "POST", body: JSON.stringify({ through }) });
        if (threadVersion.current === version) {
          if (pendingReceipt.current === through) pendingReceipt.current = null;
        }
      } else {
        await api(path + "?through=" + encodeURIComponent(through), { method: "POST" });
      }
      notifyChanged();
      return true;
    } catch {
      return false; // The next poll retries.
    }
  }, []);

  const readVisible = useCallback(() => {
    const target = activeRef.current;
    const list = listRef.current;
    const receipt = directReceipt.current;
    if (!target || roomId(target) || list?.dataset.thread !== target || initialLoading.current ||
        receipt.inFlight || document.hidden || !document.hasFocus()) return;

    const bounds = list.getBoundingClientRect();
    const top = Math.max(bounds.top, 0);
    const bottom = Math.min(bounds.bottom, window.innerHeight);
    const incoming = list.querySelectorAll<HTMLElement>("[data-incoming-id]");
    for (let index = incoming.length - 1; index >= 0; index--) {
      const item = incoming[index];
      const id = item.dataset.incomingId;
      const time = chatTimestamp(item.dataset.incomingAt ?? "");
      if (!id || !Number.isFinite(time)) continue;
      if (time <= receipt.through) return;
      const row = item.getBoundingClientRect();
      const visibleHeight = Math.min(row.bottom, bottom) - Math.max(row.top, top);
      if (visibleHeight <= 0 || visibleHeight < Math.min(row.height, bottom - top) / 2) continue;

      receipt.inFlight = true;
      void markRead(target, id).then((success) => {
        if (success) receipt.through = time;
        receipt.inFlight = false;
      });
      return;
    }
  }, [markRead]);

  useEffect(() => {
    window.addEventListener("focus", readVisible);
    document.addEventListener("visibilitychange", readVisible);
    return () => {
      window.removeEventListener("focus", readVisible);
      document.removeEventListener("visibilitychange", readVisible);
    };
  }, [readVisible]);

  const loadContacts = useCallback(async () => {
    try {
      const list = await api<ChatContact[]>(roomsPath + "/contacts");
      setContacts(list);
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
      setRooms(list);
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
    const refresh = () => { void loadContacts(); void loadRooms(); };
    window.addEventListener(MESSAGES_CHANGED_EVENT, refresh);
    const t = window.setInterval(() => {
      if (!document.hidden) {
        void loadContacts();
        void loadRooms();
      }
    }, CONTACTS_POLL_MS);
    return () => { window.clearInterval(t); window.removeEventListener(MESSAGES_CHANGED_EVENT, refresh); };
  }, [loadContacts, loadRooms]);

  const activeRoom = rooms.find((room) => room.id === roomId(activeId));
  const activeContact = contacts.find((c) => c.user_id === activeId);
  const activeName = activeRoom?.title ?? activeContact?.name;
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

  // Personal receipts are sent after the loaded messages are visible.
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
        if (roomId(activeId)) {
          setHasOlder(t.messages.length === ROOM_PAGE_SIZE);
          if (last) void markRead(activeId, last.id);
        } else {
          setPeerReadAt(t.peer_last_read_at ? chatTimestamp(t.peer_last_read_at) : 0);
        }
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
        if (latest) {
          const cur = cursor.current;
          if (!cur || latest.created_at.localeCompare(cur.created_at) >= 0) cursor.current = latest;
        }
        setMessages((prev) => {
          const byId = new Map(prev.map((m) => [m.id, m]));
          let changed = false;
          for (const msg of t2.messages) {
            const old = byId.get(msg.id);
            if (!old) {
              byId.set(msg.id, msg);
              changed = true;
              continue;
            }
            if (old.body !== msg.body || old.edited_at !== msg.edited_at) {
              byId.set(msg.id, { ...old, ...msg });
              changed = true;
            }
          }
          if (!changed) return prev;
          const combined = Array.from(byId.values());
          return combined.sort((a, b) => a.created_at.localeCompare(b.created_at));
        });
        if (id) {
          if (latest && t2.messages.some((m) => !m.mine)) void markRead(activeId, latest.id);
          else if (pendingReceipt.current) void markRead(activeId, pendingReceipt.current);
        } else {
          setPeerReadAt(t2.peer_last_read_at ? chatTimestamp(t2.peer_last_read_at) : 0);
          readVisible();
        }
      } catch (err) {
        if (id && threadVersion.current === version && err instanceof Error && err.message === "Чат недоступен") {
          setMessages([]);
          setText("");
          setScreenshot(null);
          setMembersOpen(false);
          setRooms((prev) => prev.filter((room) => room.id !== id));
          setError(err.message);
        }
      } finally {
        inFlight = false;
      }
    }, THREAD_POLL_MS);
    return () => window.clearInterval(t);
  }, [activeId, markRead, readVisible]);

  // Keep the view pinned to the newest message unless the user scrolled up.
  const pinAndRead = useCallback(() => {
    const el = listRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
    readVisible();
  }, [readVisible]);

  useEffect(() => {
    pinAndRead();
  }, [messages, threadLoading, activeId, activeName, pinAndRead]);

  function onScroll() {
    const el = listRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    readVisible();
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

  async function postMessage(target: string | null, body: FormData | string, onSent?: () => void) {
    if (!target || target !== activeRef.current || initialLoading.current || sendingRef.current) return;
    const version = threadVersion.current;
    const isFile = body instanceof FormData;
    sendingRef.current = true;
    setSending(true);
    setError("");
    try {
      const msg = await api<ChatMessage>(threadPath(target) + (isFile ? "/files" : ""), {
        method: "POST",
        body,
      });
      if (threadVersion.current === version) {
        onSent?.();
        appendSent(msg);
      }
    } catch (err) {
      if (threadVersion.current === version) {
        setError(err instanceof Error ? err.message : isFile ? "Не удалось отправить файл" : "Не удалось отправить сообщение");
      }
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  function startReply(m: ChatMessage) {
    setEditingId(null);
    setReplyTo(toReplyDraft(m));
    setSelectedId(m.id);
    setEmojiOpen(false);
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  function startEdit(m: ChatMessage) {
    if (!m.mine || m.kind !== "text" || !m.body) return;
    setReplyTo(null);
    setScreenshot(null);
    setEditingId(m.id);
    setSelectedId(m.id);
    setText(m.body);
    setEmojiOpen(false);
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  async function saveEdit(body: string) {
    if (!editingId || sendingRef.current) return;
    const version = threadVersion.current;
    sendingRef.current = true;
    setSending(true);
    setError("");
    try {
      const msg = await api<ChatMessage>(roomsPath + "/" + encodeURIComponent(editingId), {
        method: "PATCH",
        body: JSON.stringify({ body }),
      });
      if (threadVersion.current !== version) return;
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, ...msg } : m)));
      setText((value) => (value.trim() === body ? "" : value));
      setEditingId(null);
      setSelectedId(null);
      setEmojiOpen(false);
      notifyChanged();
    } catch (err) {
      if (threadVersion.current === version) {
        setError(err instanceof Error ? err.message : "Не удалось изменить сообщение");
      }
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  function sendDraft(e?: FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if (!body && !screenshot) return;
    if (editingId) {
      if (!body || screenshot) return;
      void saveEdit(body);
      return;
    }
    const replyId = replyTo?.id || null;
    const payload = screenshot
      ? filePayload(screenshot, "screenshot", body, replyId)
      : JSON.stringify({ body, reply_to_id: replyId });
    void postMessage(activeId, payload, () => {
      setText((value) => value.trim() === body ? "" : value);
      if (screenshot) setScreenshot(null);
      setReplyTo(null);
      setSelectedId(null);
      setEmojiOpen(false);
    });
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      sendDraft();
    }
  }

  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const pasted = Array.from(e.clipboardData.files).find((file) => file.type.startsWith("image/")) ??
      Array.from(e.clipboardData.items).find((item) => item.kind === "file" && item.type.startsWith("image/"))?.getAsFile();
    if (!pasted) return;
    e.preventDefault();
    if (sendingRef.current || initialLoading.current) return;
    const extension = SCREENSHOT_EXTENSIONS.get(pasted.type);
    if (!extension || !pasted.size || pasted.size > MAX_SCREENSHOT_BYTES) {
      setError("Выберите скриншот в формате PNG, JPEG или WebP размером до 15 МБ");
      return;
    }
    setError("");
    const name = "Скриншот." + extension;
    setScreenshot(new File([pasted], name, { type: pasted.type }));
  }

  function onPickFile(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (f) {
      const replyId = replyTo?.id || null;
      void postMessage(activeId, filePayload(f, "file", "", replyId), () => {
        setReplyTo(null);
        setSelectedId(null);
      });
    }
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
      const replyId = replyTo?.id || null;
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (streamRef.current === stream) streamRef.current = null;
        const type = recorder.mimeType || "audio/webm";
        const blob = new Blob(chunks, { type });
        if (!cancelRecRef.current && threadVersion.current === version && blob.size > 0) {
          const file = new File([blob], type.includes("mp4") ? "voice.m4a" : "voice.webm", { type });
          void postMessage(target, filePayload(file, "voice", "", replyId), () => {
            setReplyTo(null);
            setSelectedId(null);
          });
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
                  {activeRoom.task_card_id ? "Переписка по задаче" : activeRoom.kind === "department" ? "Участники по назначению в отдел" : "Закрытая группа"}
                </div>}
                {activeRoom?.task_card_id && <Link href={`/tasks?card=${encodeURIComponent(activeRoom.task_card_id)}`}>
                  Открыть задачу
                </Link>}
              </div>
              {activeRoom && !activeRoom.task_card_id && <button className="btn btn-ghost" type="button" onClick={() => setMembersOpen(true)}>
                <IconPeople aria-hidden /> {memberLabel(activeRoom.member_count)}
              </button>}
            </header>
            <div className="chat__list" ref={listRef} data-thread={activeId} onScroll={onScroll} onLoadCapture={pinAndRead}>
              {hasOlder && <button type="button" className="btn btn-ghost chat__older" disabled={olderLoading}
                onClick={() => void loadOlder()}>{olderLoading ? "Загружаем…" : "Предыдущие сообщения"}</button>}
              {threadLoading ? <p className="empty-hint">Загружаем…</p> : null}
              {!threadLoading && messages.length === 0 ? (
                <p className="empty-hint">Сообщений пока нет. Напишите первым.</p>
              ) : null}
              {messages.map((m) => (
                <MessageBubble
                  key={m.id}
                  m={m}
                  showAuthor={Boolean(activeRoom)}
                  peerReadAt={peerReadAt}
                  selected={selectedId === m.id}
                  onReply={startReply}
                  onEdit={startEdit}
                  onSelect={(msg) => setSelectedId((cur) => (cur === msg.id ? null : msg.id))}
                />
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
              <form className="chat__compose-box" onSubmit={sendDraft}>
                {editingId && (
                  <div className="chat__reply-draft">
                    <div>
                      <strong>Редактирование</strong>
                      <small>Измените текст и нажмите Enter</small>
                    </div>
                    <button
                      type="button"
                      className="chat__icon-btn"
                      disabled={sending}
                      aria-label="Отменить редактирование"
                      title="Отменить редактирование"
                      onClick={() => { setEditingId(null); setSelectedId(null); setText(""); }}
                    >
                      ×
                    </button>
                  </div>
                )}
                {replyTo && (
                  <div className="chat__reply-draft">
                    <div>
                      <strong>Ответ · {replyTo.author_name || "сообщение"}</strong>
                      <small>{replyPreview(replyTo)}</small>
                    </div>
                    <button
                      type="button"
                      className="chat__icon-btn"
                      disabled={sending}
                      aria-label="Отменить ответ"
                      title="Отменить ответ"
                      onClick={() => { setReplyTo(null); setSelectedId(null); }}
                    >
                      ×
                    </button>
                  </div>
                )}
                {screenshot && (
                  <div className="chat__draft">
                    {screenshotUrl && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={screenshotUrl} alt="Предпросмотр скриншота" />
                    )}
                    <span>
                      <strong>{screenshot.name}</strong>
                      <small>{formatSize(screenshot.size)}</small>
                    </span>
                    <button type="button" className="chat__icon-btn" disabled={sending}
                      aria-label="Убрать скриншот" title="Убрать скриншот"
                      onClick={() => { setScreenshot(null); setError(""); }}>×</button>
                  </div>
                )}
                <div className="chat__composer">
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
                  <div className="chat__emoji-wrap">
                    <button
                      type="button"
                      className="chat__icon-btn"
                      data-emoji-toggle
                      onClick={() => setEmojiOpen((open) => !open)}
                      disabled={sending || threadLoading}
                      aria-label="Смайлики"
                      title="Смайлики"
                      aria-expanded={emojiOpen}
                    >
                      😊
                    </button>
                    {emojiOpen ? (
                      <div className="chat__emoji-pop" role="dialog" aria-label="Выбор смайлика">
                        <EmojiPicker
                          theme={emojiTheme}
                          width={320}
                          height={360}
                          previewConfig={{ showPreview: false }}
                          skinTonesDisabled
                          searchPlaceHolder="Поиск…"
                          onEmojiClick={(emoji) => {
                            setText((value) => value + emoji.emoji);
                            setEmojiOpen(false);
                            requestAnimationFrame(() => inputRef.current?.focus());
                          }}
                        />
                      </div>
                    ) : null}
                  </div>
                  <textarea
                    ref={inputRef}
                    className="chat__input"
                    rows={1}
                    placeholder={editingId ? "Изменить сообщение…" : replyTo ? "Ваш ответ…" : "Сообщение…"}
                    value={text}
                    maxLength={4000}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={onKeyDown}
                    onPaste={onPaste}
                  />
                  {canRecord && !text.trim() && !screenshot ? (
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
                    <button type="submit" className="btn" disabled={sending || threadLoading || (!text.trim() && !screenshot)}>
                      Отправить
                    </button>
                  )}
                </div>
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
