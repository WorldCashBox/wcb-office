import { NextRequest, NextResponse } from "next/server";
import { accessTokenFromCookieHeader } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_TASKS =
  process.env.TASKS_API_URL || "https://tasks.worldcashbox.ru";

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
    if (orgId !== "wcb") return false;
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

  // Soft claim check (unverified decode): Tasks verifies JWT with shared secret.
  const token = authorization.replace(/^Bearer\s+/i, "").trim();
  if (!claimsAllowTasksProxy(token)) {
    return NextResponse.json({ error: "Нет доступа к задачам" }, { status: 403 });
  }

  const subpath = pathParts.join("/");
  const url = new URL(req.url);
  const target = `${upstreamBase()}/api/${subpath}${url.search}`;

  const headers = new Headers();
  headers.set("authorization", authorization);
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
