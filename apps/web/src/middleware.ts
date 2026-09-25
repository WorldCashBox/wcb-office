import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { accessCookieNameFromRequest } from "@/lib/demo";

const PUBLIC_PATHS = [
  "/login",
  "/signup",
  "/verify",
  "/forgot-password",
  "/reset-password",
  "/invite",
];

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const cookieName = accessCookieNameFromRequest(request.headers, request.nextUrl.hostname);
  const isPublic = PUBLIC_PATHS.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );

  if (isPublic) {
    if (pathname.startsWith("/login") && request.cookies.get(cookieName)?.value) {
      const next = request.nextUrl.searchParams.get("next") || "/";
      if (next.startsWith("http://") || next.startsWith("https://")) {
        try {
          const u = new URL(next);
          const host = u.hostname.toLowerCase();
          if (cookieName.startsWith("wcb_demo_")) {
            if (host === "office.demo.worldcashbox.ru" || host.endsWith(".demo.worldcashbox.ru")) {
              return NextResponse.redirect(u);
            }
          } else if (host === "worldcashbox.ru" || host.endsWith(".worldcashbox.ru")) {
            return NextResponse.redirect(u);
          }
        } catch {
          /* ignore */
        }
      } else if (next.startsWith("/") && !next.startsWith("//")) {
        return NextResponse.redirect(new URL(next, request.url));
      }
      return NextResponse.redirect(new URL("/", request.url));
    }
    return NextResponse.next();
  }

  if (!request.cookies.get(cookieName)?.value) {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", pathname);
    return NextResponse.redirect(login);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|.*\\..*).*)"],
};
