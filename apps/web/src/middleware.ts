import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const ACCESS_COOKIE = "wcb_access";

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname.startsWith("/login")) {
    if (request.cookies.get(ACCESS_COOKIE)?.value) {
      const next = request.nextUrl.searchParams.get("next") || "/";
      if (next.startsWith("http://") || next.startsWith("https://")) {
        try {
          const u = new URL(next);
          const host = u.hostname.toLowerCase();
          if (host === "worldcashbox.ru" || host.endsWith(".worldcashbox.ru")) {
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

  if (!request.cookies.get(ACCESS_COOKIE)?.value) {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", pathname);
    return NextResponse.redirect(login);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|.*\\..*).*)"],
};
