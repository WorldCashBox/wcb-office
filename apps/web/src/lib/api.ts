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
  headers.set("Content-Type", "application/json");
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
    throw new Error(data.detail || data.error || `HTTP ${res.status}`);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}
