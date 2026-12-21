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
  role: string;
  org_id: string;
  modules: string[];
};

export type ConfirmedSessionContext = {
  userKey: string;
  orgKey: string;
};

export type SessionErrorKind =
  | "unauthorized"
  | "forbidden"
  | "session_context_changed"
  | "office_unavailable"
  | "refresh_failed";

export class SessionError extends Error {
  readonly kind: SessionErrorKind;

  constructor(kind: SessionErrorKind, message: string) {
    super(message);
    this.name = "SessionError";
    this.kind = kind;
  }
}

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

type SessionListener = (ctx: ConfirmedSessionContext | null) => void;

let confirmedContext: ConfirmedSessionContext | null = null;
const sessionListeners = new Set<SessionListener>();
let refreshInFlight: Promise<boolean> | null = null;

function notifySessionListeners() {
  for (const listener of sessionListeners) {
    try {
      listener(confirmedContext);
    } catch {
      /* ignore listener errors */
    }
  }
}

function setConfirmedSessionContext(next: ConfirmedSessionContext | null) {
  const prev = confirmedContext;
  const same =
    (prev === null && next === null) ||
    (prev !== null &&
      next !== null &&
      prev.userKey === next.userKey &&
      prev.orgKey === next.orgKey);
  confirmedContext = next;
  if (!same) notifySessionListeners();
}

/** Confirmed user/org from /auth/me (not localStorage/JWT parse). */
export function getConfirmedSessionContext(): ConfirmedSessionContext | null {
  return confirmedContext;
}

export function subscribeSessionContext(listener: SessionListener): () => void {
  sessionListeners.add(listener);
  listener(confirmedContext);
  return () => {
    sessionListeners.delete(listener);
  };
}

function contextFromUser(user: { id?: string; org_id?: string } | null | undefined): ConfirmedSessionContext | null {
  const userKey = typeof user?.id === "string" ? user.id.trim() : "";
  const orgKey = typeof user?.org_id === "string" ? user.org_id.trim() : "";
  if (!userKey || !orgKey) return null;
  return { userKey, orgKey };
}

function isAuthPublicPath(path: string): boolean {
  return (
    path.includes("/api/v1/auth/login") ||
    path.includes("/api/v1/auth/refresh") ||
    path.includes("/api/v1/auth/logout") ||
    path.includes("/api/v1/auth/public-config") ||
    path.includes("/api/v1/auth/forgot-password") ||
    path.includes("/api/v1/auth/reset-password") ||
    path.includes("/api/v1/signup")
  );
}

/** CAS loser / post-refresh: wait briefly for winner Set-Cookie before giving up. */
const CAS_RECONFIRM_ATTEMPTS = 8;
const CAS_RECONFIRM_DELAY_MS = 100;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Macrotask redirect so Promise rejection handlers observe the error first.
 * queueMicrotask before throw queues redirect ahead of catch reactions.
 */
function scheduleAuthRedirect(redirect: () => void) {
  setTimeout(redirect, 0);
}

function redirectToLogin() {
  if (typeof window === "undefined") return;
  if (window.location.pathname.startsWith("/login")) return;
  const next = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  window.location.href = `/login?next=${encodeURIComponent(next)}`;
}

/**
 * One /me probe. 401/unusable → false. 503/network → office_unavailable (keep context).
 */
async function reconfirmOfficeSessionOnce(): Promise<boolean> {
  let res: Response;
  try {
    res = await fetch("/api/v1/auth/me", {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" },
    });
  } catch {
    throw new SessionError("office_unavailable", "Office auth unavailable");
  }
  if (res.status === 503) {
    throw new SessionError("office_unavailable", "Office auth unavailable");
  }
  if (!res.ok) return false;
  const body = (await res.json().catch(() => null)) as User | null;
  const ctx = contextFromUser(body);
  if (!ctx) return false;
  setConfirmedSessionContext(ctx);
  return true;
}

/** Bounded reconfirm after delayed winner Set-Cookie. */
async function reconfirmOfficeSession(): Promise<boolean> {
  for (let attempt = 0; attempt < CAS_RECONFIRM_ATTEMPTS; attempt++) {
    if (attempt > 0) await sleep(CAS_RECONFIRM_DELAY_MS);
    if (await reconfirmOfficeSessionOnce()) return true;
  }
  return false;
}

export async function refreshSessionOnce(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const res = await fetch("/api/v1/auth/refresh", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
      });
      if (res.status === 503) {
        throw new SessionError("office_unavailable", "Office auth unavailable");
      }
      // Await reconfirm inside flight (winner and CAS loser). Do not clear until /me settles.
      return await reconfirmOfficeSession();
    } catch (err) {
      if (err instanceof SessionError) throw err;
      throw new SessionError("office_unavailable", "Office auth unavailable");
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

type ApiInit = RequestInit & {
  skipAuthRedirect?: boolean;
  skipRefresh?: boolean;
  _retried?: boolean;
};

export class HttpError extends Error {
  constructor(message: string, public readonly status: number, public readonly body: unknown) {
    super(message);
    this.name = "HttpError";
  }
}

export async function api<T>(path: string, init: ApiInit = {}): Promise<T> {
  clearLegacyToken();
  const { skipAuthRedirect, skipRefresh, _retried, ...fetchInit } = init;
  const headers = new Headers(fetchInit.headers);
  const isFormData = typeof FormData !== "undefined" && fetchInit.body instanceof FormData;
  if (!isFormData && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const requestContext = getConfirmedSessionContext();

  let res: Response;
  try {
    res = await fetch(path, { ...fetchInit, headers, credentials: "include" });
  } catch {
    if (path.includes("/api/v1/auth/me")) {
      throw new SessionError("office_unavailable", "Office auth unavailable");
    }
    throw new TypeError(`Network error for ${path}`);
  }

  if (res.status === 401 && !skipRefresh && !_retried && !isAuthPublicPath(path)) {
    let refreshed = false;
    try {
      refreshed = await refreshSessionOnce();
    } catch (err) {
      if (err instanceof SessionError && err.kind === "office_unavailable") {
        throw err;
      }
      refreshed = false;
    }
    if (refreshed) {
      const after = getConfirmedSessionContext();
      const isMeProbe = path.includes("/api/v1/auth/me");
      if (!requestContext && !isMeProbe) {
        throw new SessionError(
          "session_context_changed",
          "Request started without confirmed session context",
        );
      }
      if (!after) {
        throw new SessionError("unauthorized", "Unauthorized");
      }
      if (
        requestContext &&
        (requestContext.userKey !== after.userKey || requestContext.orgKey !== after.orgKey)
      ) {
        throw new SessionError(
          "session_context_changed",
          "Session user/org changed during refresh",
        );
      }
      return api<T>(path, { ...init, _retried: true, skipRefresh: true });
    }
    setConfirmedSessionContext(null);
    clearLegacyToken();
    const authErr = new SessionError("unauthorized", "Unauthorized");
    if (!skipAuthRedirect) {
      scheduleAuthRedirect(() => redirectToLogin());
    }
    throw authErr;
  }

  if (res.status === 401) {
    setConfirmedSessionContext(null);
    clearLegacyToken();
    // Login/signup/reset: stay on the form and surface the API detail.
    // Do not redirect — that feels like a random kick.
    if (isAuthPublicPath(path)) {
      const data = await res.json().catch(() => ({}));
      const detail = (data as { detail?: unknown }).detail;
      let message = "Неверный email или пароль";
      if (typeof detail === "string" && detail.trim()) {
        if (detail === "Invalid credentials") {
          message = "Неверный email или пароль";
        } else if (detail === "email_not_verified" || detail === "signup_expired") {
          message = detail;
        } else {
          message = detail;
        }
      }
      throw new Error(message);
    }
    const authErr = new SessionError("unauthorized", "Unauthorized");
    if (!skipAuthRedirect) {
      scheduleAuthRedirect(() => redirectToLogin());
    }
    throw authErr;
  }

  if (res.status === 503 && path.includes("/api/v1/auth/")) {
    throw new SessionError("office_unavailable", "Office auth unavailable");
  }

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const detail = data.detail ?? data.error;
    let message = `HTTP ${res.status}`;
    if (typeof detail === "string") {
      if (detail === "Invalid credentials") {
        message = "Неверный email или пароль";
      } else if (detail === "email_not_verified" || detail === "signup_expired") {
        message = detail;
      } else {
        message = detail;
      }
    } else if (Array.isArray(detail) && detail.length) {
      const first = detail[0];
      message =
        typeof first === "object" && first && "msg" in first
          ? String((first as { msg: string }).msg)
          : String(first);
    } else if (detail && typeof detail.message === "string") {
      message = detail.message;
    }
    throw new HttpError(message, res.status, data);
  }
  if (path.includes("/api/v1/auth/logout")) {
    setConfirmedSessionContext(null);
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      await navigator.serviceWorker.getRegistration("/")
        .then(reg => reg?.pushManager?.getSubscription())
        .then(sub => sub?.unsubscribe()).catch(() => {});
    }
  }
  if (res.status === 204) return undefined as T;
  const body = (await res.json()) as T;

  if (path.includes("/api/v1/auth/me") || path.includes("/api/v1/auth/login") || path.includes("/api/v1/auth/refresh")) {
    const user = (body as { user?: User } & User).user ?? (body as User);
    if (user && typeof user === "object" && "id" in user && "org_id" in user) {
      setConfirmedSessionContext(contextFromUser(user as User));
    }
  }

  return body;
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
