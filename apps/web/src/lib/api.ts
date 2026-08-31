export type ModuleItem = {
  id: string;
  name: string;
  sku: string;
  base_url: string;
  menu_path: string;
  description: string;
};

export type User = {
  id: string;
  email: string;
  name: string;
  last_name?: string;
  first_name?: string;
  middle_name?: string;
  phone?: string;
  phone_ext?: string;
  role: string;
  org_id: string;
  modules: string[];
};

export type YandexProblem = {
  code: string;
  severity: string;
  updated: string | null;
};

export type YandexWebmaster = {
  url: string;
  site_url: string;
  verified: boolean;
  indexed: number | null;
  excluded: number | null;
  sqi: number | null;
  problems: YandexProblem[];
};

export type YandexMetrikaDay = {
  date: string;
  visits: number;
  users: number;
  pageviews: number;
  bounce_rate: number | null;
};

export type YandexMetrika = {
  counter_id: number;
  counter_name: string;
  visits: number;
  users: number;
  pageviews: number;
  bounce_rate: number | null;
  daily: YandexMetrikaDay[];
};

export type YandexSiteAnalytics = {
  key: string;
  label: string;
  domain: string;
  webmaster: YandexWebmaster | null;
  metrika: YandexMetrika | null;
  error: string | null;
};

export type YandexOverview = {
  days: number;
  sites: YandexSiteAnalytics[];
};

/** Drop pre-cookies-only token if present (one-time migration). */
export function clearLegacyToken() {
  if (typeof window === "undefined") return;
  localStorage.removeItem("wcb_office_token");
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  clearLegacyToken();
  const headers = new Headers(init.headers);
  if (!(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(path, { ...init, headers, credentials: "include" });
  if (res.status === 401) {
    clearLegacyToken();
    if (typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
      window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
    }
    throw new Error("Unauthorized");
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const detail = data.detail ?? data.error;
    let message = `HTTP ${res.status}`;
    if (typeof detail === "string") {
      message = detail;
    } else if (Array.isArray(detail) && detail.length) {
      const first = detail[0];
      message =
        typeof first === "object" && first && "msg" in first
          ? String((first as { msg: string }).msg)
          : String(first);
    }
    throw new Error(message);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

export type MailingList = {
  id: string;
  name: string;
  description: string;
  recipient_count: number;
  active_count: number;
  unsubscribed_count: number;
  created_at?: string | null;
};

export type MailingCampaign = {
  id: string;
  list_id: string;
  name: string;
  subject: string;
  body_html: string;
  body_text: string;
  status: string;
  consent_confirmed: boolean;
  stats: Record<string, number>;
  started_at?: string | null;
  finished_at?: string | null;
  created_at?: string | null;
};

export type MailingSendLog = {
  id: string;
  email: string;
  status: string;
  error: string;
  sent_at?: string | null;
  created_at?: string | null;
};

export type MailingImportResult = {
  added: number;
  updated: number;
  skipped: number;
  skipped_rows: { row: string; email: string; reason: string }[];
  total_in_list: number;
};

export type MailingSenderStatus = {
  configured: boolean;
  provider: string;
  from_email: string;
  from_name: string;
  host: string;
  source: string;
  source_label: string;
  hint: string;
  howto: string[];
  editable: boolean;
};

export type MailingAccountConfig = {
  enabled: boolean;
  preset: string;
  from_name: string;
  from_email: string;
  smtp_host: string;
  smtp_port: number;
  smtp_security: string;
  smtp_user: string;
  smtp_password_set: boolean;
  imap_enabled: boolean;
  imap_host: string;
  imap_port: number;
  imap_security: string;
  imap_user: string;
  imap_password_set: boolean;
  updated_at?: string | null;
  presets: Record<string, { label: string }>;
};

export type MailingAccountTestResult = {
  ok: boolean;
  smtp_ok: boolean;
  imap_ok: boolean | null;
  imap_skipped: boolean;
  message: string;
};
