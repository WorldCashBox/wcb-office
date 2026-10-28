export type OfficeNotification = {
  id: string;
  title: string | null;
  body: string;
  priority: string;
  source: string | null;
  tags: string[];
  channels: string[];
  entity_namespace: string | null;
  entity_type: string | null;
  entity_id: string | null;
  entity_url: string | null;
  created_at: string | null;
  read_at: string | null;
  unread: boolean;
};

export type UnreadCount = {
  count: number;
};

export type AttentionPrefs = { sound: boolean; flash_title: boolean; desktop: boolean };

export type KindPrefs = { enabled: boolean; days?: number; percent?: number; floor?: number };

export type NotificationPrefs = {
  attention: AttentionPrefs;
  kinds: Record<string, KindPrefs>;
};

export type TelegramChannel = {
  available?: boolean;
  linked: boolean;
  enabled: boolean;
  min_priority: "low" | "normal" | "high";
};

export type AgentToken = {
  id: string;
  name: string;
  min_priority: string;
  kinds: string[];
  webhook_url: string | null;
  last_seen_at: string | null;
};
