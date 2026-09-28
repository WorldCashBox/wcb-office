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

async function proxy(req: NextRequest, pathParts: string[]) {
  const subpath = pathParts.join("/");
  const url = new URL(req.url);
  const target = `${upstreamBase()}/api/${subpath}${url.search}`;

  const headers = new Headers();
  const authorization = authFromRequest(req);
  if (authorization) headers.set("authorization", authorization);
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
