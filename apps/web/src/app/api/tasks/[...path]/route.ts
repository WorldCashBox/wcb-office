import { NextRequest, NextResponse } from "next/server";
import { accessTokenFromCookieHeader } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_TASKS =
  process.env.TASKS_API_URL || "https://tasks.worldcashbox.ru";

const OFFICE_API = (process.env.OFFICE_API_URL || "http://127.0.0.1:8010").replace(/\/$/, "");
const DEPARTMENTS = new Set(["all", "development", "engineering", "managers", "marketing"]);

/** Подписанное рабочее место из Office API. Без него Tasks открывает только доску разработки. */
async function workspaceContext(authorization: string, department: string | null): Promise<{token: string | null; status: number}> {
  try {
    const qs = department && DEPARTMENTS.has(department) ? `?department=${department}` : "";
    const res = await fetch(`${OFFICE_API}/api/v1/workspaces/tasks-context${qs}`, {
      headers: { authorization },
      cache: "no-store",
    });
    if (!res.ok) return {token: null, status: res.status === 401 || res.status === 403 ? res.status : 503};
    const json = (await res.json()) as { token?: string };
    return {token: json.token ?? null, status: json.token ? 200 : 503};
  } catch {
    return {token: null, status: 503};
  }
}

function upstreamBase() {
  return DEFAULT_TASKS.replace(/\/$/, "");
}

/** undici fetch forbids setting Cookie — lift access JWT into Authorization. */
function authFromRequest(req: NextRequest): string | null {
  const existing = req.headers.get("authorization");
  if (existing) return existing;
  const cookie = req.headers.get("cookie") || "";
  const token = accessTokenFromCookieHeader(cookie, req.headers);
  if (!token) return null;
  return `Bearer ${token}`;
}

/** Unverified JWT payload peek for defense-in-depth (Tasks verifies signature). */
function claimsAllowTasksProxy(token: string): boolean {
  try {
    const parts = token.split(".");
    if (parts.length < 2) return false;
    const json = Buffer.from(parts[1]!.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString(
      "utf8",
    );
    const payload = JSON.parse(json) as {
      org_id?: unknown;
      modules?: unknown;
      type?: unknown;
    };
    if (payload.type !== "access") return false;
    const orgId = typeof payload.org_id === "string" ? payload.org_id.trim() : "";
    if (!orgId) return false;
    const modules = Array.isArray(payload.modules) ? payload.modules : [];
    return modules.includes("board");
  } catch {
    return false;
  }
}

async function proxy(req: NextRequest, pathParts: string[]) {
  const authorization = authFromRequest(req);
  if (!authorization) {
    return NextResponse.json({ error: "Требуется авторизация" }, { status: 401 });
  }

  const token = authorization.replace(/^Bearer\s+/i, "").trim();
  if (!claimsAllowTasksProxy(token)) {
    return NextResponse.json({ error: "Нет доступа к задачам" }, { status: 403 });
  }

  const subpath = pathParts.join("/");
  const url = new URL(req.url);
  const target = `${upstreamBase()}/api/${subpath}${url.search}`;

  const headers = new Headers();
  headers.set("authorization", authorization);
  // Клиентский заголовок отдела не пробрасываем: Tasks доверяет только подписанному контексту.
  const context = await workspaceContext(authorization, req.headers.get("x-tasks-department"));
  if (!context.token) {
    return NextResponse.json({ error: context.status === 403 ? "Нет доступа к задачам" : "Не удалось проверить доступ к задачам" }, {status: context.status});
  }
  headers.set("x-workspace-context", context.token);
  const contentType = req.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  const accept = req.headers.get("accept");
  if (accept) headers.set("accept", accept);

  const init: RequestInit = {
    method: req.method,
    headers,
    redirect: "manual",
  };

  if (req.method !== "GET" && req.method !== "HEAD") {
    init.body = Buffer.from(await req.arrayBuffer());
  }

  let upstream: Response;
  try {
    upstream = await fetch(target, init);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Tasks API unreachable";
    return NextResponse.json({ error: message }, { status: 502 });
  }

  const outHeaders = new Headers();
  const pass = ["content-type", "cache-control", "etag", "last-modified"];
  for (const key of pass) {
    const v = upstream.headers.get(key);
    if (v) outHeaders.set(key, v);
  }

  const setCookies =
    typeof upstream.headers.getSetCookie === "function"
      ? upstream.headers.getSetCookie()
      : [];
  for (const c of setCookies) {
    outHeaders.append("set-cookie", c);
  }

  return new NextResponse(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: outHeaders,
  });
}

type Ctx = { params: { path: string[] } };

export async function GET(req: NextRequest, ctx: Ctx) {
  return proxy(req, ctx.params.path ?? []);
}
export async function POST(req: NextRequest, ctx: Ctx) {
  return proxy(req, ctx.params.path ?? []);
}
export async function PATCH(req: NextRequest, ctx: Ctx) {
  return proxy(req, ctx.params.path ?? []);
}
export async function PUT(req: NextRequest, ctx: Ctx) {
  return proxy(req, ctx.params.path ?? []);
}
export async function DELETE(req: NextRequest, ctx: Ctx) {
  return proxy(req, ctx.params.path ?? []);
}
