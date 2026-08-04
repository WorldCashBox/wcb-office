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
  label: string;
  login: string;
  url: string;
  instructions: string;
  has_secret: boolean;
  secret?: string | null;
};

export type LinkedByRole = { role: string; items: ResourceLink[] };

export type CounterpartyDetail = Counterparty & {
  owned_resources: Resource[];
  links_by_role: LinkedByRole[];
  projects: Project[];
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
  hosted_at: "Хостится у",
  registered_at: "Зарегистрирован у",
  uses: "Использует",
  dns_at: "DNS у",
  account_of: "Кабинет",
};

export const ROLE_REVERSE: Record<string, string> = {
  hosted_at: "Хостит",
  registered_at: "Домены / регистрация",
  uses: "Связанные ресурсы",
  dns_at: "DNS",
  account_of: "Кабинеты",
};

export const KIND_LABELS: Record<string, string> = {
  site: "сайт",
  bitrix: "битрикс",
  partner: "партнёрка",
  app: "приложение",
  other: "прочее",
};

export const RESOURCE_TYPE_LABELS: Record<string, string> = {
  site: "сайт",
  domain: "домен",
  vps: "VPS",
  panel: "панель",
  bot: "бот",
  bitrix: "битрикс",
  hosting: "хостинг",
  other: "прочее",
};

export const CP_TYPE_LABELS: Record<string, string> = {
  partner: "партнёр",
  contractor: "подрядчик",
  other: "прочее",
};

export function roleLabel(role: string, reverse = false): string {
  return (reverse ? ROLE_REVERSE[role] : ROLE_LABELS[role]) || role;
}
