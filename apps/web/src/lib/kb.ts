export type Counterparty = {
  id: string;
  name: string;
  type: string;
  contacts: string;
  summary: string;
  purpose: string;
  notes: string;
};

export type Project = {
  id: string;
  name: string;
  kind: string;
  scope: string;
  status: string;
  summary: string;
  purpose: string;
  notes: string;
  manager: string;
  executor: string;
  repo_url: string;
  chat_url: string;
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

export type Resource = {
  id: string;
  name: string;
  type: string;
  url: string;
  summary: string;
  purpose: string;
  notes: string;
  is_ours: boolean;
  stack_order: number;
  counterparty_id: string | null;
  project_id: string | null;
  project_name?: string | null;
  counterparty_name?: string | null;
  outbound_links?: ResourceLink[];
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
  board_links?: BoardProjectLink[];
};

export type BoardProjectLink = {
  id: string;
  title: string;
};

export type KbProjectLink = {
  id: string;
  name: string;
};

export type GraphNode = {
  id: string;
  kind: "project" | "resource" | "counterparty" | "board_project" | string;
  label: string;
  type: string;
  href: string;
  project_id?: string | null;
  summary?: string;
};

export type GraphEdge = {
  id: string;
  source: string;
  target: string;
  role: string;
  label: string;
};

export type GraphData = {
  nodes: GraphNode[];
  edges: GraphEdge[];
};

export const ROLE_LABELS: Record<string, string> = {
  hosted_at: "хостинг",
  registered_at: "регистратор",
  uses: "использует",
  dns_at: "DNS",
  account_of: "кабинет",
  client: "заказчик",
  belongs_to: "в проекте",
  board_project: "Задачи",
};

export const ROLE_REVERSE: Record<string, string> = {
  hosted_at: "хостит",
  registered_at: "домены",
  uses: "ресурсы",
  dns_at: "DNS",
  account_of: "кабинеты",
  client: "заказчик",
  belongs_to: "содержит",
  board_project: "техкарта",
};

export const ROLE_VERB: Record<string, string> = {
  hosted_at: "хостится на",
  registered_at: "зарегистрирован в",
  uses: "использует",
  dns_at: "DNS у",
  account_of: "кабинет у",
  client: "заказчик",
  belongs_to: "входит в",
  board_project: "на доске",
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
  chat: "чат",
  mail: "почта",
  repo: "репозиторий",
  other: "прочее",
};

export const CP_TYPE_LABELS: Record<string, string> = {
  partner: "партнёр",
  contractor: "подрядчик",
  client: "клиент",
  other: "прочее",
};

export const PROJECT_STATUS_LABELS: Record<string, string> = {
  active: "в работе",
  handoff: "сдача",
  done: "закрыт",
  paused: "пауза",
};

export const PROJECT_STATUS_OPTIONS = Object.entries(PROJECT_STATUS_LABELS).map(([value, label]) => ({
  value,
  label,
}));

export const KIND_OPTIONS = Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label }));

export const SCOPE_LABELS: Record<string, string> = {
  internal: "Внутрянка",
  client: "Клиенты",
  infra: "Инфра",
  partner: "Партнёрки",
};

export const SCOPE_ORDER = ["internal", "client", "infra", "partner"] as const;

export const SCOPE_OPTIONS = Object.entries(SCOPE_LABELS).map(([value, label]) => ({ value, label }));

export const STACK_KIND_FILTERS = [
  { id: "all", label: "Все" },
  { id: "site", label: "Сайты" },
  { id: "bitrix", label: "Битрикс" },
  { id: "app", label: "Приложения" },
  { id: "partner", label: "Партнёрки" },
  { id: "other", label: "Прочее" },
] as const;

export function scopeLabel(scope: string): string {
  return SCOPE_LABELS[scope] || scope;
}
export const RESOURCE_TYPE_OPTIONS = Object.entries(RESOURCE_TYPE_LABELS).map(([value, label]) => ({
  value,
  label,
}));
export const CP_TYPE_OPTIONS = Object.entries(CP_TYPE_LABELS).map(([value, label]) => ({ value, label }));
export const ROLE_OPTIONS = Object.entries(ROLE_LABELS)
  .filter(([value]) => !["belongs_to", "board_project"].includes(value))
  .map(([value, label]) => ({ value, label }));

export function canEditKb(role: string | undefined | null): boolean {
  return role === "admin" || role === "integrator" || role === "manager";
}

/** Full ResourceIn body for PATCH/POST (API replaces all fields). */
export function resourceWriteBody(
  r: Pick<
    Resource,
    | "name"
    | "type"
    | "url"
    | "summary"
    | "purpose"
    | "notes"
    | "is_ours"
    | "counterparty_id"
    | "project_id"
    | "stack_order"
  > & { project_id?: string | null; stack_order?: number }
) {
  return {
    name: r.name,
    type: r.type || "other",
    url: r.url || "",
    summary: r.summary || "",
    purpose: r.purpose || "",
    notes: r.notes || "",
    is_ours: Boolean(r.is_ours),
    counterparty_id: r.counterparty_id || null,
    project_id: r.project_id ?? null,
    stack_order: r.stack_order ?? 0,
  };
}

export function canSeeSecrets(role: string | undefined | null): boolean {
  return role === "admin" || role === "integrator";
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

/** Human sentence fragment: «хостится на Beget». */
export function relationVerb(role: string): string {
  return ROLE_VERB[role] || roleLabel(role);
}

export function linkTargetName(link: ResourceLink): string {
  return (link.counterparty_name || link.target_resource_name || "—").trim() || "—";
}

export function linkTargetHref(link: ResourceLink): string | null {
  if (link.counterparty_id) return `/kb/counterparties/${link.counterparty_id}`;
  if (link.target_resource_id) return `/kb/resources/${link.target_resource_id}`;
  return null;
}

/** Full sentence: «Сайт хостится на Beget». */
export function relationSentence(
  role: string,
  subject: string,
  objectName: string
): string {
  const subj = (subject || "").trim() || "Объект";
  const obj = (objectName || "").trim() || "—";
  return `${subj} ${relationVerb(role)} ${obj}`;
}

/** Short stack line: «Beget (хостинг)». */
export function linkStackHint(link: ResourceLink): string {
  const name = linkTargetName(link);
  const role = roleLabel(link.role);
  return `${name} (${role})`;
}

export function dependsOnLines(links: ResourceLink[] | undefined | null): string[] {
  if (!links?.length) return [];
  return links.map((l) => linkStackHint(l));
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

function formatRuNumber(n: number, options?: Intl.NumberFormatOptions): string {
  // ru-RU uses U+202F / NBSP between digit groups — visually too wide in UI.
  return n
    .toLocaleString("ru-RU", options)
    .replace(/[\u00A0\u202F]/g, "\u200A");
}

function formatMoney(value: unknown, currency = "RUR"): string {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return "";
  const cur = currency === "RUR" || currency === "RUB" ? "₽" : String(currency);
  return `${formatRuNumber(n, { maximumFractionDigits: 2 })} ${cur}`;
}

function formatDiskRu(mbOrGb: unknown, unit: "mb" | "gb"): string {
  const n = typeof mbOrGb === "number" ? mbOrGb : Number(mbOrGb);
  if (!Number.isFinite(n) || n <= 0) return "";
  if (unit === "gb") return `${n} ГБ`;
  if (n >= 1024) return `${Math.round(n / 1024)} ГБ`;
  return `${Math.round(n)} МБ`;
}

function formatQuota(usedMb: unknown, limitMb: unknown): string {
  const used = typeof usedMb === "number" ? usedMb : Number(usedMb);
  const limit = typeof limitMb === "number" ? limitMb : Number(limitMb);
  if (!Number.isFinite(used) || !Number.isFinite(limit)) return "";
  const usedLabel = used >= 1024 ? `${formatRuNumber(used / 1024, { maximumFractionDigits: 1 })} ГБ` : `${used} МБ`;
  const limitLabel =
    limit >= 1024
      ? `${formatRuNumber(Math.round(limit / 1024))} ГБ`
      : `${formatRuNumber(limit)} МБ`;
  return `${usedLabel} из ${limitLabel}`;
}

function formatExpiryDate(raw: unknown): string {
  const text = String(raw || "").trim();
  if (!text) return "";
  const m = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}.${m[2]}.${m[1]}`;
  return text;
}

export type LiveSummaryItem = {
  label: string;
  value: string;
  warn?: boolean;
};

/** Account / bills summary for live provider blocks. */
export function liveSummaryItems(
  payload: Record<string, unknown> | null | undefined
): LiveSummaryItem[] {
  if (!payload || typeof payload !== "object") return [];
  const account =
    payload.account && typeof payload.account === "object"
      ? (payload.account as Record<string, unknown>)
      : {};
  const bills =
    payload.bills && typeof payload.bills === "object"
      ? (payload.bills as Record<string, unknown>)
      : {};
  const items: LiveSummaryItem[] = [];
  const currency = String(account.currency || "RUR");
  const balance = formatMoney(account.balance, currency);
  if (balance) {
    const balNum = Number(account.balance);
    items.push({
      label: "баланс",
      value: balance,
      warn: Number.isFinite(balNum) && balNum < 100,
    });
  }
  if (account.plan) items.push({ label: "план", value: String(account.plan) });
  const credit = formatMoney(account.credit, currency);
  if (credit && Number(account.credit) > 0) items.push({ label: "кредит", value: credit });
  const rate = formatMoney(account.rate_month, "RUR");
  if (rate) items.push({ label: "хостинг", value: `${rate}/мес` });
  if (account.sites != null && account.sites !== "") {
    const limit =
      account.sites_limit != null && account.sites_limit !== "" ? ` из ${account.sites_limit}` : "";
    items.push({ label: "сайты", value: `${account.sites}${limit}` });
  }
  const quota = formatQuota(account.quota_mb, account.quota_limit_mb);
  if (quota) items.push({ label: "диск", value: quota });
  const unpaid = Number(bills.unpaid_count || 0);
  if (unpaid > 0) {
    const total = formatMoney(bills.unpaid_total, currency);
    items.push({
      label: unpaid === 1 ? "счёт" : "счета",
      value: total ? `${unpaid}, ${total}` : String(unpaid),
      warn: true,
    });
  }
  return items;
}

/** @deprecated use liveSummaryItems */
export function liveSummaryParts(payload: Record<string, unknown> | null | undefined): string[] {
  return liveSummaryItems(payload).map((p) => `${p.label} ${p.value}`);
}

export function liveMetaParts(item: Record<string, unknown>): string[] {
  const daysLeft = typeof item.days_left === "number" ? item.days_left : null;
  const expiryDate = formatExpiryDate(item.expiration_date);
  let expiry = "";
  if (expiryDate && daysLeft != null) {
    expiry =
      item.expiring_soon === true
        ? `до ${expiryDate}, ещё ${daysLeft} дн`
        : `до ${expiryDate}`;
  } else if (expiryDate) {
    expiry = `до ${expiryDate}`;
  } else if (daysLeft != null) {
    expiry = item.expiring_soon === true ? `ещё ${daysLeft} дн` : `через ${daysLeft} дн`;
  }

  const cpu =
    item.cpu != null && item.cpu !== ""
      ? (() => {
          const n = Number(item.cpu);
          if (!Number.isFinite(n)) return `${item.cpu} ядра`;
          const m10 = n % 10;
          const m100 = n % 100;
          if (m10 === 1 && m100 !== 11) return `${n} ядро`;
          if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return `${n} ядра`;
          return `${n} ядер`;
        })()
      : "";
  const mem =
    item.memory_mb != null && item.memory_mb !== ""
      ? (() => {
          const size = formatDiskRu(item.memory_mb, "mb");
          return size ? `${size} ОЗУ` : "";
        })()
      : "";
  const disk =
    item.disk_gb != null && item.disk_gb !== ""
      ? `${formatDiskRu(item.disk_gb, "gb")} диск`
      : item.disk_used_mb != null
        ? (() => {
            const size = formatDiskRu(item.disk_used_mb, "mb");
            return size ? `${size} занято` : "";
          })()
        : "";
  const price =
    item.price_month != null && item.price_month !== ""
      ? `${formatRuNumber(Number(item.price_month))} ₽/мес`
      : "";

  return [
    transportLabel(item.transport),
    item.ip ? String(item.ip) : "",
    cpu,
    mem,
    disk,
    price,
    item.os ? String(item.os) : "",
    item.config ? String(item.config) : "",
    expiry,
    statusLabel(item.state || item.status),
  ].filter(Boolean);
}

/** Turn API partial_errors into short Russian hints. */
export function livePartialErrorHints(errors: unknown[]): string[] {
  const out: string[] = [];
  for (const raw of errors) {
    const text = String(raw || "").trim();
    if (!text) continue;
    const lower = text.toLowerCase();
    if (lower.includes("access_denied_from_ip")) {
      out.push("IP не в белом списке API");
    } else if (lower.startsWith("balance:")) {
      out.push("баланс недоступен");
    } else if (lower.startsWith("bills:")) {
      out.push("счета недоступны");
    } else if (lower.startsWith("account:")) {
      out.push("данные аккаунта недоступны");
    } else if (lower.startsWith("cloud:")) {
      out.push("облачные сервисы недоступны");
    } else {
      out.push("часть данных недоступна");
    }
  }
  return [...new Set(out)];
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

