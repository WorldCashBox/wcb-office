/** Demo host / cookie helpers — keep in sync with API `access_cookie_name()`. */

export const PROD_ACCESS_COOKIE = "wcb_access";
export const DEMO_ACCESS_COOKIE = "wcb_demo_access";

export function hostFromHeaders(headers: Headers): string {
  const xf = headers.get("x-forwarded-host");
  if (xf) return xf.split(",")[0]!.trim().split(":")[0]!.toLowerCase();
  const h = headers.get("host");
  if (h) return h.split(":")[0]!.toLowerCase();
  return "";
}

/** Client-side demo detection (avoid nav flash before public-config). */
export function isDemoHost(hostname?: string): boolean {
  const host = (
    hostname ?? (typeof window !== "undefined" ? window.location.hostname : "")
  ).toLowerCase();
  if (!host) return false;
  return host === "office.demo.worldcashbox.ru" || host.endsWith(".demo.worldcashbox.ru");
}

/** Build-time flag for demo web (set NEXT_PUBLIC_DEMO_MODE=1 when building demo). */
export function isDemoBuild(): boolean {
  return process.env.NEXT_PUBLIC_DEMO_MODE === "1" || process.env.OFFICE_DEMO_MODE === "1";
}

export function isDemoRequest(hostname?: string, headers?: Headers): boolean {
  if (isDemoBuild()) return true;
  const host = hostname || (headers ? hostFromHeaders(headers) : "");
  return isDemoHost(host);
}

export function accessCookieName(hostname?: string): string {
  return isDemoHost(hostname) || isDemoBuild() ? DEMO_ACCESS_COOKIE : PROD_ACCESS_COOKIE;
}

/** Prefer Host / X-Forwarded-Host over nextUrl (which is 127.0.0.1 behind nginx). */
export function accessCookieNameFromRequest(headers: Headers, fallbackHostname?: string): string {
  if (isDemoBuild()) return DEMO_ACCESS_COOKIE;
  const host = hostFromHeaders(headers) || (fallbackHostname ?? "").toLowerCase();
  return isDemoHost(host) ? DEMO_ACCESS_COOKIE : PROD_ACCESS_COOKIE;
}

/**
 * Lift JWT from Cookie for BFF → Tasks.
 * On demo always use demo cookie; if both exist, never send prod SSO JWT upstream.
 */
export function accessTokenFromCookieHeader(cookieHeader: string, headers: Headers): string | null {
  const want = accessCookieNameFromRequest(headers);
  const re = new RegExp(`(?:^|;\\s*)${want}=([^;]+)`);
  const match = cookieHeader.match(re);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]!);
  } catch {
    return match[1]!;
  }
}
