"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function PlatformTabs() {
  const pathname = usePathname();
  const offerings = pathname.startsWith("/platform/offerings");
  const orgs = pathname.startsWith("/platform/organizations");
  return (
    <nav className="platform-tabs" aria-label="Разделы платформы">
      <Link
        href="/platform/offerings"
        className={`platform-tab${offerings ? " is-active" : ""}`}
      >
        Тарифы
      </Link>
      <Link
        href="/platform/organizations"
        className={`platform-tab${orgs ? " is-active" : ""}`}
      >
        Организации
      </Link>
    </nav>
  );
}

export function PlatformDenied() {
  return (
    <div className="people-denied" role="status">
      <p className="people-denied__title">Только для платформы WCB</p>
      <p className="people-denied__text">
        Тарифами и подписками управляют администраторы WorldCashBox. Переключитесь в эту организацию.
      </p>
    </div>
  );
}

export function isPlatformAdmin(user: { role: string; org_id: string } | null): boolean {
  return !!user && user.role === "admin" && user.org_id === "wcb";
}
