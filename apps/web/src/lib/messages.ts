export type MessageKind = "text" | "file" | "voice" | "task_event";

export type ChatFile = {
  id: string;
  name: string;
  mime_type: string;
  size: number;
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
  created_at: string;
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
};

export function fileUrl(fileId: string): string {
  return `/api/v1/messages/files/${fileId}/content`;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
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
