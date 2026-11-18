/** Shared safeNext for login / select-org / middleware recovery links. */

const FALLBACK = "/";

const AUTH_LOOP_PREFIXES = [
  "/login",
  "/select-org",
  "/signup",
  "/verify",
  "/forgot-password",
  "/reset-password",
  "/invite",
];

function isAuthLoopPath(pathname: string): boolean {
  return AUTH_LOOP_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`) || pathname.startsWith(`${p}?`),
  );
}

/**
 * Allow Office relative path+query, or full Hub (and other *.worldcashbox.ru) URL
 * with path+query+hash. Reject protocol-relative, foreign origins, auth self-loops.
 */
export function safeNext(raw: string | null | undefined, fallback: string = FALLBACK): string {
  if (!raw) return fallback;
  if (raw === "/invite") return raw;

  if (raw.startsWith("/") && !raw.startsWith("//")) {
    try {
      const u = new URL(raw, "http://office.local");
      if (isAuthLoopPath(u.pathname)) return fallback;
      return `${u.pathname}${u.search}${u.hash}`;
    } catch {
      return fallback;
    }
  }

  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return fallback;
    const host = u.hostname.toLowerCase();
    if (host !== "worldcashbox.ru" && !host.endsWith(".worldcashbox.ru")) {
      return fallback;
    }
    if (isAuthLoopPath(u.pathname)) return fallback;
    return u.toString();
  } catch {
    return fallback;
  }
}
