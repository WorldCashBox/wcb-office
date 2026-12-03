export type MessageKind = "text" | "file" | "voice" | "task_event";

export type ChatFile = {
  id: string;
  name: string;
  mime_type: string;
  size: number;
};

export type ChatReply = {
  id: string;
  author_name: string | null;
  body: string;
  kind: MessageKind | string;
};

export type ChatMessage = {
  id: string;
  author_id: string | null;
  author_name: string | null;
  mine: boolean;
  kind: MessageKind;
  body: string;
  file: ChatFile | null;
  entity_url: string | null;
  entity_id: string | null;
  reply_to?: ChatReply | null;
  created_at: string;
  edited_at?: string | null;
};

export type ChatContact = {
  user_id: string;
  name: string;
  conversation_id: string | null;
  unread: number;
  last_message: { kind: MessageKind; preview: string; created_at: string } | null;
};

export type ChatThread = {
  conversation_id: string | null;
  messages: ChatMessage[];
  peer_last_read_at?: string | null;
};

export type ChatRoomKind = "group" | "department";

export type ChatRoom = {
  id: string;
  kind: ChatRoomKind;
  title: string;
  member_count: number;
  can_manage: boolean;
  unread: number;
  last_message: ChatContact["last_message"];
  task_card_id?: string | null;
};

export type ChatMember = {
  user_id: string;
  name: string;
  is_owner: boolean;
};

export type ChatDepartment = { id: string; title: string; user_ids: string[] };

export const roomsPath = "/api/v1/messages";
export function roomTarget(id: string): string {
  return "room:" + id;
}

export function roomId(target: string | null): string | null {
  return target?.startsWith("room:") ? target.slice(5) : null;
}

export function threadPath(target: string): string {
  const id = roomId(target);
  return roomsPath + (id ? "/rooms/" + encodeURIComponent(id) : "/dm/" + encodeURIComponent(target));
}

export function memberLabel(count: number): string {
  const last = count % 10;
  const teen = count % 100 >= 11 && count % 100 <= 14;
  return count + " " + (!teen && last === 1 ? "участник" : !teen && last >= 2 && last <= 4 ? "участника" : "участников");
}

export function fileUrl(fileId: string): string {
  return `/api/v1/messages/files/${fileId}/content`;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
}

export function chatTimestamp(iso: string): number {
  const utc = /(?:Z|[+-]\d{2}:\d{2})$/.test(iso) ? iso : iso + "Z";
  const fraction = /\.(\d+)/.exec(utc)?.[1] ?? "";
  // The server can distinguish messages sent within the same millisecond.
  return Date.parse(utc) * 1000 + Number(fraction.padEnd(6, "0").slice(3, 6));
}

export function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const time = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return time;
  return `${d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" })}, ${time}`;
}

export function contactInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0] ?? "?").slice(0, 2).toUpperCase();
}

/** "Фамилия Имя Отчество" -> "Имя" for compact chips. */
export function chipName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts.length >= 2 ? parts[1] : (parts[0] ?? "");
}
