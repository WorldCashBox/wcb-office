export type ClientStatus = "lead" | "active" | "paused" | "lost";

export const CLIENT_STATUS_LABEL: Record<string, string> = {
  lead: "Лид",
  active: "Клиент",
  paused: "Пауза",
  lost: "Потерян",
};

export const CLIENT_STATUS_OPTIONS = (Object.keys(CLIENT_STATUS_LABEL) as ClientStatus[]).map((v) => ({
  value: v,
  label: CLIENT_STATUS_LABEL[v],
}));

export const SOURCE_LABEL: Record<string, string> = { manual: "Вручную", sbis: "СБИС", bitrix: "Битрикс" };
export const DEAL_KIND_LABEL: Record<string, string> = { new_product: "Новый продукт", renewal: "Продление" };
export const DEAL_STATUS_LABEL: Record<string, string> = { open: "В работе", won: "Успех", lost: "Отказ" };
export const EQUIPMENT_STATUS_LABEL: Record<string, string> = {
  in_use: "В работе",
  repair: "В ремонте",
  decommissioned: "Списано",
};
export const INTERACTION_LABEL: Record<string, string> = {
  note: "Заметка",
  call: "Звонок",
  message: "Сообщение",
  email: "Письмо",
  meeting: "Встреча",
  system: "Событие",
};
export const CHANNEL_LABEL: Record<string, string> = {
  phone: "Телефон",
  email: "Почта",
  whatsapp: "WhatsApp",
  telegram: "Telegram",
  max: "MAX",
  other: "Другое",
};

export type ClientRow = {
  id: string;
  name: string;
  kind: "legal" | "ip";
  inn: string;
  status: ClientStatus;
  owner_id: string | null;
  owner_name: string;
  parent_client_id: string | null;
  source: string;
  external_id: string | null;
  custom: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  primary_contact: { name: string; phone: string } | null;
  last_interaction_at: string | null;
};

export type ClientList = { items: ClientRow[]; total: number; limit: number; offset: number };

export type Channel = { id: string; kind: string; value: string; external_id: string | null };
export type Contact = { id: string; name: string; position: string; is_primary: boolean; channels: Channel[] };

export type ClientDetail = Omit<ClientRow, "primary_contact" | "last_interaction_at"> & {
  contacts: Contact[];
  summary: {
    deals_open: number;
    deals_won_amount: number;
    equipment_count: number;
    last_interaction_at: string | null;
  };
  can_edit: boolean;
  can_share: boolean;
  can_revoke: boolean;
};

export type FieldDef = {
  id: string;
  key: string;
  label: string;
  type: "text" | "number" | "date" | "bool" | "select";
  section: string;
  options: string[];
  engineer_visible: boolean;
};

export type Deal = {
  id: string;
  title: string;
  product: string;
  kind: string;
  amount: number;
  status: string;
  owner_name: string;
  closed_at: string | null;
  created_at: string;
};

export type Interaction = {
  id: string;
  kind: string;
  source: string;
  occurred_at: string;
  author_name: string;
  body: string;
};

export type Branch = {
  id: string;
  name: string;
  address: string;
  phone: string;
  position: number;
  created_at: string;
};

export type Equipment = {
  id: string;
  product_id?: string | null;
  product_name?: string | null;
  branch_id?: string | null;
  branch_name?: string | null;
  name: string;
  model: string;
  serial_number: string;
  status: string;
  note: string;
};

export type SavedView = { id: string; name: string; filters: Record<string, string> };
export type ClientsSettings = { visibility_mode: string; level: string; can_manage: boolean };
export type DirectoryUser = { id: string; name: string; first_name: string };

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("ru-RU", { day: "numeric", month: "short", year: "numeric" });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function formatMoney(n: number): string {
  return `${Math.round(n).toLocaleString("ru-RU")} ₽`;
}

export type Grant = { user_id: string; user_name: string; level: string };

export const GRANT_LEVEL_LABEL: Record<string, string> = {
  read: "Только просмотр",
  write: "Просмотр и правка",
};

export const FIELD_TYPE_LABEL: Record<string, string> = {
  text: "Текст",
  number: "Число",
  date: "Дата",
  bool: "Да или нет",
  select: "Выбор из списка",
};

export const VISIBILITY_LABEL: Record<string, { title: string; hint: string }> = {
  all: {
    title: "Все видят всех клиентов",
    hint: "Любой сотрудник с доступом к клиентам видит всю базу организации.",
  },
  own_and_granted: {
    title: "Только свои и выданные",
    hint: "Сотрудник видит клиентов, за которых отвечает или которых создал, и тех, к кому ему дали доступ. Руководители видят всех.",
  },
};
