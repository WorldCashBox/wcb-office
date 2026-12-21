import { NextRequest, NextResponse } from "next/server";
import { accessCookieNameFromRequest, accessTokenFromCookieHeader } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_TASKS =
  process.env.TASKS_API_URL || "https://tasks.worldcashbox.ru";

const OFFICE_API = (process.env.OFFICE_API_URL || "http://127.0.0.1:8010").replace(/\/$/, "");
const DEPARTMENTS = new Set(["all", "development", "engineering", "managers", "marketing"]);

/** Подписанное рабочее место из Office API. Без него Tasks открывает только доску разработки. */
async function workspaceContext(authorization: string, department: string | null): Promise<{token: string | null; accessToken?: string; status: number}> {
  try {
    const qs = department && DEPARTMENTS.has(department) ? `?department=${department}` : "";
    const res = await fetch(`${OFFICE_API}/api/v1/workspaces/tasks-context${qs}`, {
      headers: { authorization },
      cache: "no-store",
    });
    if (!res.ok) return {token: null, status: res.status === 401 || res.status === 403 ? res.status : 503};
    const json = (await res.json()) as { token?: string; access_token?: string };
    return {token: json.token ?? null, accessToken: json.access_token, status: json.token && json.access_token ? 200 : 503};
  } catch {
    return {token: null, status: 503};
  }
}

function upstreamBase() {
  return DEFAULT_TASKS.replace(/\/$/, "");
}

/** Cookie сессии офиса. Браузер уже прислал её на /api/tasks; Tasks на соседнем хосте читает ту же cookie. */
function authFromRequest(req: NextRequest): string | null {
  const existing = req.headers.get("authorization");
  if (existing) return existing;
  const cookie = req.headers.get("cookie") || "";
  const token =
    accessTokenFromCookieHeader(cookie, req.headers) ||
    req.cookies.get(accessCookieNameFromRequest(req.headers))?.value ||
    null;
  if (!token) return null;
  return `Bearer ${token}`;
}

async function proxy(req: NextRequest, pathParts: string[]) {
  const authorization = authFromRequest(req);
  if (!authorization) {
    return NextResponse.json({ error: "Требуется авторизация" }, { status: 401 });
  }

  const subpath = pathParts.join("/");
  const url = new URL(req.url);
  const target = `${upstreamBase()}/api/${subpath}${url.search}`;

  const headers = new Headers();
  // Клиентский заголовок отдела не пробрасываем: Tasks доверяет только подписанному контексту.
  const context = await workspaceContext(authorization, req.headers.get("x-tasks-department"));
  if (!context.token || !context.accessToken) {
    return NextResponse.json({ error: context.status === 403 ? "Нет доступа к задачам" : "Не удалось проверить доступ к задачам" }, {status: context.status});
  }
  headers.set("authorization", `Bearer ${context.accessToken}`);
  headers.set("x-workspace-context", context.token);
  // Серверный fetch сам cookie браузера не подставляет. Без неё Tasks отвечает «Требуется авторизация», хотя офис уже принял сессию.
  const cookie = req.headers.get("cookie");
  if (cookie) headers.set("cookie", cookie);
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
