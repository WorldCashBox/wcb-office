"use client";

import { useEffect, useId, useLayoutEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { api, clearLegacyToken } from "@/lib/api";
import { BrandLockup } from "@/components/BrandLockup";
import { NotificationBell } from "@/components/NotificationBell";
import { ThemeToggle } from "@/components/ThemeToggle";
import { rememberRecent } from "@/lib/recent";

const SIDEBAR_PIN_KEY = "wcb_office_sidebar_pinned";

type NavItem = {
  id: string;
  href: string;
  label: string;
  hint: string;
  external: boolean;
  /** If set, item is shown only when user has this module (or id === "office"). */
  moduleId?: string;
  /** Admin-only nav items */
  adminOnly?: boolean;
  match?: (path: string) => boolean;
};

const NAV: NavItem[] = [
  {
    id: "office",
    href: "/",
    label: "Обзор",
    hint: "Дашборд",
    external: false,
    match: (p) => p === "/",
  },
  {
    id: "knowledge",
    moduleId: "knowledge",
    href: "/kb",
    label: "База",
    hint: "Техкарты",
    external: false,
    match: (p) => p.startsWith("/kb"),
  },
  {
    id: "analytics",
    moduleId: "analytics",
    href: "/analytics",
    label: "Аналитика",
    hint: "Метрика",
    external: false,
    match: (p) => p.startsWith("/analytics"),
  },
  {
    id: "mailings",
    moduleId: "mailings",
    href: "/mailings",
    label: "Рассылки",
    hint: "Email",
    external: false,
    match: (p) => p.startsWith("/mailings"),
  },
  {
    id: "content",
    moduleId: "content",
    href: "https://hub.worldcashbox.ru",
    label: "Контент",
    hint: "Content Hub",
    external: true,
  },
  {
    id: "board",
    moduleId: "board",
    href: "/board",
    label: "Доска",
    hint: "Канбан",
    external: false,
    match: (p) => p.startsWith("/board"),
  },
  {
    id: "site",
    moduleId: "site",
    href: "https://worldcashbox.ru/admin",
    label: "Сайт",
    hint: "Админка",
    external: true,
  },
  {
    id: "users",
    href: "/users",
    label: "Люди",
    hint: "Доступы",
    external: false,
    adminOnly: true,
    match: (p) => p.startsWith("/users"),
  },
  {
    id: "partner-leads",
    href: "/partner-leads",
    label: "Заявки",
    hint: "Партнёрка Bitrix",
    external: false,
    adminOnly: true,
    match: (p) => p.startsWith("/partner-leads"),
  },
  {
    id: "audit",
    href: "/audit",
    label: "Журнал",
    hint: "Действия",
    external: false,
    adminOnly: true,
    match: (p) => p.startsWith("/audit"),
  },
];

type ShellProps = {
  children: React.ReactNode;
  userName?: string;
  userModules?: string[];
  userRole?: string;
};

export function Shell({ children, userName, userModules, userRole }: ShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [sidebarPinned, setSidebarPinned] = useState(true);
  const [sidebarPeek, setSidebarPeek] = useState(false);
  const [modules, setModules] = useState<string[] | undefined>(userModules);
  const [role, setRole] = useState<string | undefined>(userRole);
  const [displayName, setDisplayName] = useState<string | undefined>(userName);
  const titleId = useId();

  useLayoutEffect(() => {
    try {
      const pinned = localStorage.getItem(SIDEBAR_PIN_KEY) !== "0";
      setSidebarPinned(pinned);
      document.documentElement.setAttribute("data-sidebar", pinned ? "pinned" : "unpinned");
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (userModules) setModules(userModules);
    if (userRole) setRole(userRole);
    if (userName) setDisplayName(userName);
  }, [userModules, userRole, userName]);

  useEffect(() => {
    if (userModules && userRole && userName) return;
    api<{ modules: string[]; role: string; name: string }>("/api/v1/auth/me")
      .then((u) => {
        setModules(u.modules);
        setRole(u.role);
        setDisplayName(u.name);
      })
      .catch(() => {
        /* page may redirect */
      });
  }, [userModules, userRole, userName]);

  useEffect(() => {
    setMenuOpen(false);
    setSidebarPeek(false);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen && !(sidebarPeek && !sidebarPinned)) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (menuOpen) setMenuOpen(false);
      if (sidebarPeek && !sidebarPinned) setSidebarPeek(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen, sidebarPeek, sidebarPinned]);

  function setPinned(next: boolean) {
    setSidebarPinned(next);
    setSidebarPeek(false);
    try {
      localStorage.setItem(SIDEBAR_PIN_KEY, next ? "1" : "0");
      document.documentElement.setAttribute("data-sidebar", next ? "pinned" : "unpinned");
    } catch {
      /* ignore */
    }
  }

  async function logout() {
    try {
      await api("/api/v1/auth/logout", { method: "POST" });
    } catch {
      /* ignore */
    }
    clearLegacyToken();
    router.replace("/login");
  }

  function onNavClick(item: NavItem) {
    rememberRecent({
      id: item.id,
      label: item.label,
      href: item.href,
      external: item.external,
    });
    setMenuOpen(false);
  }

  const allowed = modules ?? null;
  const visibleNav = NAV.filter((item) => {
    if (item.adminOnly && role !== "admin") return false;
    if (!item.moduleId) return true;
    if (!allowed) return true;
    return allowed.includes(item.moduleId);
  });

  const nav = (
    <nav className="side-nav" aria-labelledby={titleId}>
      <p id={titleId} className="side-nav__label">
        Модули
      </p>
      <ul className="side-nav__list">
        {visibleNav.map((item) => {
          const active = !item.external && item.match ? item.match(pathname) : false;
          const className = `side-nav__link${active ? " is-active" : ""}`;
          if (item.external) {
            return (
              <li key={item.id}>
                <a
                  className={className}
                  href={item.href}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => onNavClick(item)}
                >
                  <span className="side-nav__name">{item.label}</span>
                  <span className="side-nav__hint">{item.hint}</span>
                </a>
              </li>
            );
          }
          return (
            <li key={item.id}>
              <Link className={className} href={item.href} onClick={() => onNavClick(item)}>
                <span className="side-nav__name">{item.label}</span>
                <span className="side-nav__hint">{item.hint}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );

  return (
    <div
      className={[
        "shell",
        menuOpen ? "is-nav-open" : "",
        sidebarPinned ? "" : "is-sidebar-unpinned",
        !sidebarPinned && sidebarPeek ? "is-sidebar-peek" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div
        className="sidebar-host"
        onMouseEnter={() => {
          if (!sidebarPinned) setSidebarPeek(true);
        }}
        onMouseLeave={(e) => {
          if (sidebarPinned) return;
          const active = document.activeElement;
          if (active && e.currentTarget.contains(active)) return;
          setSidebarPeek(false);
        }}
      >
        {!sidebarPinned ? (
          <button
            type="button"
            className="sidebar-rail"
            aria-label="Показать навигацию"
            aria-expanded={sidebarPeek}
            aria-controls="office-sidebar"
            onFocus={() => setSidebarPeek(true)}
            onClick={() => setSidebarPeek(true)}
          />
        ) : null}

        <aside
          id="office-sidebar"
          className="sidebar"
          aria-label="Навигация офиса"
          onFocusCapture={() => {
            if (!sidebarPinned) setSidebarPeek(true);
          }}
          onBlurCapture={(e) => {
            if (sidebarPinned) return;
            const next = e.relatedTarget as Node | null;
            if (next && e.currentTarget.contains(next)) return;
            setSidebarPeek(false);
          }}
        >
          <div className="sidebar__head">
            <div className="sidebar__brand">
              <BrandLockup showOfficeBadge />
            </div>
            <button
              type="button"
              className="sidebar-pin"
              aria-pressed={sidebarPinned}
              aria-label={sidebarPinned ? "Скрыть панель" : "Закрепить панель"}
              title={sidebarPinned ? "Скрыть панель" : "Закрепить панель"}
              onClick={() => setPinned(!sidebarPinned)}
            >
              <span className="sidebar-pin__icon" aria-hidden>
                {sidebarPinned ? (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                    <path
                      d="M4 4.75h9.5A2.75 2.75 0 0 1 16.25 7.5v9A2.75 2.75 0 0 1 13.5 19.25H4"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M13.5 4.75v14.5M8.25 9.5 5.75 12l2.5 2.5"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                ) : (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                    <path
                      d="M15 4.75v4.2l2.7 2.7V14H6.3v-2.35L9 8.95V4.75"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M12 14v5.25"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    />
                  </svg>
                )}
              </span>
            </button>
          </div>
          {nav}
        </aside>
      </div>

      {menuOpen ? (
        <button
          type="button"
          className="nav-backdrop"
          aria-label="Закрыть навигацию"
          onClick={() => setMenuOpen(false)}
        />
      ) : null}

      <div className="shell-body">
        <header className="topbar">
          <button
            type="button"
            className="menu-toggle"
            aria-expanded={menuOpen}
            aria-controls="office-sidebar-drawer"
            aria-label={menuOpen ? "Закрыть разделы" : "Открыть разделы"}
            onClick={() => setMenuOpen((v) => !v)}
          >
            <span className="menu-toggle__icon" aria-hidden>
              {menuOpen ? (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M6.5 6.5l11 11M17.5 6.5l-11 11"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  />
                </svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M4.5 7h15M4.5 12h15M4.5 17h15"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  />
                </svg>
              )}
            </span>
          </button>
          <div className="topbar-user">
            <ThemeToggle />
            <NotificationBell />
            {displayName ? (
              <Link
                href="/profile"
                className={`topbar-user__name${pathname.startsWith("/profile") ? " is-active" : ""}`}
                title="Профиль"
              >
                {displayName}
              </Link>
            ) : null}
            <button type="button" className="btn" onClick={logout}>
              Выйти
            </button>
          </div>
        </header>
        <main className="main">{children}</main>
      </div>

      {menuOpen ? (
        <div
          id="office-sidebar-drawer"
          className="sidebar-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Разделы"
        >
          <div className="sidebar__brand">
            <BrandLockup showOfficeBadge />
          </div>
          {nav}
        </div>
      ) : null}
    </div>
  );
}
