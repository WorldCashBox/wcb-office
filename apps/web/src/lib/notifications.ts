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
