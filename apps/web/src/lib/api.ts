const TOKEN_KEY = "wcb_office_token";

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

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json");
  const token = getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const res = await fetch(path, { ...init, headers, credentials: "include" });
  if (res.status === 401) {
    clearToken();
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
