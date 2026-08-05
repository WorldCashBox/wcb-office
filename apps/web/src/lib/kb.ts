export type Counterparty = {
  id: string;
  name: string;
  type: string;
  contacts: string;
  notes: string;
};

export type Project = {
  id: string;
  name: string;
  kind: string;
  notes: string;
};

export type Resource = {
  id: string;
  name: string;
  type: string;
  url: string;
  notes: string;
  is_ours: boolean;
  counterparty_id: string | null;
  project_id: string | null;
  project_name?: string | null;
  counterparty_name?: string | null;
};

export type ResourceLink = {
  id: string;
  resource_id: string;
  role: string;
  counterparty_id: string | null;
  target_resource_id: string | null;
  resource_name?: string | null;
  resource_type?: string | null;
  resource_url?: string | null;
  project_id?: string | null;
  project_name?: string | null;
  counterparty_name?: string | null;
  target_resource_name?: string | null;
};

export type Access = {
  id: string;
  resource_id?: string;
  label: string;
  login: string;
  url: string;
  instructions: string;
  has_secret: boolean;
  secret?: string | null;
  resource_name?: string | null;
};

export type LinkedByRole = { role: string; items: ResourceLink[] };

export type CounterpartyDetail = Counterparty & {
  owned_resources: Resource[];
  links_by_role: LinkedByRole[];
  projects: Project[];
  accesses: Access[];
  live: {
    provider: string;
    fetched_at: string | null;
    error: string;
    payload: Record<string, unknown>;
  } | null;
  unmatched: Array<Record<string, unknown>>;
};

export type ProjectDetail = Project & {
  resources: Resource[];
  counterparties: Counterparty[];
  links: ResourceLink[];
};

export const ROLE_LABELS: Record<string, string> = {
  hosted_at: "хостинг",
  registered_at: "регистратор",
  uses: "использует",
  dns_at: "DNS",
  account_of: "кабинет",
};

export const ROLE_REVERSE: Record<string, string> = {
  hosted_at: "хостит",
  registered_at: "домены",
  uses: "ресурсы",
  dns_at: "DNS",
  account_of: "кабинеты",
};

export const KIND_LABELS: Record<string, string> = {
  site: "сайт",
  bitrix: "Битрикс",
  partner: "партнёрка",
  app: "приложение",
  other: "прочее",
};

export const RESOURCE_TYPE_LABELS: Record<string, string> = {
  site: "сайт",
  domain: "домен",
  vps: "сервер",
  panel: "панель",
  bot: "бот",
  bitrix: "Битрикс",
  hosting: "хостинг",
  other: "прочее",
};

export const CP_TYPE_LABELS: Record<string, string> = {
  partner: "партнёр",
  contractor: "подрядчик",
  other: "прочее",
};

export const KIND_OPTIONS = Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label }));
export const RESOURCE_TYPE_OPTIONS = Object.entries(RESOURCE_TYPE_LABELS).map(([value, label]) => ({
  value,
  label,
}));
export const CP_TYPE_OPTIONS = Object.entries(CP_TYPE_LABELS).map(([value, label]) => ({ value, label }));
export const ROLE_OPTIONS = Object.entries(ROLE_LABELS).map(([value, label]) => ({ value, label }));

export function canEditKb(role: string | undefined | null): boolean {
  return role === "admin" || role === "manager";
}

export function canSeeSecrets(role: string | undefined | null): boolean {
  return role === "admin";
}

export const STATUS_LABELS: Record<string, string> = {
  running: "работает",
  active: "активен",
  stopped: "остановлен",
  pending: "ожидание",
  creating: "создаётся",
  a: "активен",
  n: "неактивен",
  s: "приостановлен",
};

export const TRANSPORT_LABELS: Record<string, string> = {
  whatsapp: "WhatsApp",
  tgapi: "Telegram",
  telegram: "Telegram",
  max: "MAX",
  viber: "Viber",
  instagram: "Instagram",
  waba: "WhatsApp Business",
};

export function roleLabel(role: string, reverse = false): string {
  const map = reverse ? ROLE_REVERSE : ROLE_LABELS;
  return map[role] || role;
}

export function kindLabel(kind: string): string {
  return KIND_LABELS[kind] || kind;
}

export function resourceTypeLabel(type: string): string {
  return RESOURCE_TYPE_LABELS[type] || type;
}

export function cpTypeLabel(type: string): string {
  return CP_TYPE_LABELS[type] || type;
}

export function statusLabel(value: unknown): string {
  const raw = String(value || "").trim();
  if (!raw) return "";
  return STATUS_LABELS[raw.toLowerCase()] || raw;
}

export function transportLabel(value: unknown): string {
  const raw = String(value || "").trim();
  if (!raw) return "";
  return TRANSPORT_LABELS[raw.toLowerCase()] || raw;
}

export function liveMetaParts(item: Record<string, unknown>): string[] {
  return [
    transportLabel(item.transport),
    item.ip ? String(item.ip) : "",
    item.expiration_date ? `до ${item.expiration_date}` : "",
    statusLabel(item.state || item.status),
  ].filter(Boolean);
}

/** Human hint vs tech block. Seed uses `\\n---\\n` between them. */
export function splitAccessInstructions(raw: string): { human: string; tech: string } {
  const text = (raw || "").trim();
  if (!text) return { human: "", tech: "" };
  const sep = "\n---\n";
  const idx = text.indexOf(sep);
  if (idx >= 0) {
    return { human: text.slice(0, idx).trim(), tech: text.slice(idx + sep.length).trim() };
  }
  if (/secrets\/|credentials\.local|CLI:|tools\/|\.py\b|~\/|\.worldcash\//i.test(text)) {
    return { human: "", tech: text };
  }
  return { human: text, tech: "" };
}
