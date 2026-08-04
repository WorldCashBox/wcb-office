"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { api, clearToken } from "@/lib/api";

const LINKS = [
  { href: "/", label: "Офис", external: false },
  { href: "https://hub.worldcashbox.ru", label: "Контент", external: true },
  { href: "https://kanban.worldcashbox.ru", label: "Доска", external: true },
  { href: "/kb", label: "База", external: false },
];

export function Shell({ children, userName }: { children: React.ReactNode; userName?: string }) {
  const pathname = usePathname();
  const router = useRouter();

  async function logout() {
    try {
      await api("/api/v1/auth/logout", { method: "POST" });
    } catch {
      /* ignore */
    }
    clearToken();
    router.replace("/login");
  }

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">WorldCash · Офис</div>
        <nav className="nav">
          {LINKS.map((l) =>
            l.external ? (
              <a key={l.label} href={l.href} target="_blank" rel="noreferrer">
                {l.label}
              </a>
            ) : (
              <Link key={l.label} href={l.href} className={pathname === l.href ? "active" : ""}>
                {l.label}
              </Link>
            )
          )}
        </nav>
        <div className="spacer" />
        {userName ? <span className="muted">{userName}</span> : null}
        <button type="button" className="btn" onClick={logout}>
          Выйти
        </button>
      </header>
      <main className="main">{children}</main>
    </div>
  );
}
