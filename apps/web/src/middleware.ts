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
      const select = new URL("/select-org", request.url);
      select.searchParams.set("next", next);
      return NextResponse.redirect(select);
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
