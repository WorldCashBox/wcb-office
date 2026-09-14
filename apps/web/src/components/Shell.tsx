"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { api, clearLegacyToken } from "@/lib/api";
import { BrandLockup } from "@/components/BrandLockup";
import { NotificationBell } from "@/components/NotificationBell";
import { ThemeToggle } from "@/components/ThemeToggle";
import {
  IconAnalytics,
  IconAudit,
  IconBoard,
  IconChat,
  IconContent,
  IconExternal,
  IconFinance,
  IconKnowledge,
  IconLeads,
  IconMailings,
  IconOverview,
  IconPeople,
  IconSite,
} from "@/components/NavIcons";
import { rememberRecent } from "@/lib/recent";

const SIDEBAR_MODE_KEY = "wcb_office_sidebar_mode";
const SIDEBAR_PIN_LEGACY_KEY = "wcb_office_sidebar_pinned";

type SidebarMode = "pinned" | "hover" | "manual";

const MODE_ORDER: SidebarMode[] = ["pinned", "hover", "manual"];

const MODE_META: Record<SidebarMode, { label: string }> = {
  pinned: { label: "Закреплено" },
  hover: { label: "По наведению" },
  manual: { label: "По кнопке «Меню»" },
};

function readSidebarMode(): SidebarMode {
  try {
    const raw = localStorage.getItem(SIDEBAR_MODE_KEY);
    if (raw === "pinned" || raw === "hover" || raw === "manual") return raw;
    if (localStorage.getItem(SIDEBAR_PIN_LEGACY_KEY) === "0") return "hover";
  } catch {
    /* ignore */
  }
  return "pinned";
}

function writeSidebarMode(mode: SidebarMode) {
  try {
    localStorage.setItem(SIDEBAR_MODE_KEY, mode);
    localStorage.setItem(SIDEBAR_PIN_LEGACY_KEY, mode === "pinned" ? "1" : "0");
    document.documentElement.setAttribute("data-sidebar", mode);
  } catch {
    /* ignore */
  }
}

type NavIcon = (props?: { size?: number; className?: string }) => React.ReactElement;

type NavItem = {
  id: string;
  href: string;
  label: string;
  icon: NavIcon;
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
    icon: IconOverview,
    external: false,
    match: (p) => p === "/",
  },
  {
    id: "knowledge",
    moduleId: "knowledge",
    href: "/kb",
    label: "База",
    icon: IconKnowledge,
    external: false,
    match: (p) => p.startsWith("/kb"),
  },
  {
    id: "analytics",
    moduleId: "analytics",
    href: "/analytics",
    label: "Аналитика",
    icon: IconAnalytics,
    external: false,
    match: (p) => p.startsWith("/analytics"),
  },
  {
    id: "mailings",
    moduleId: "mailings",
    href: "/mailings",
    label: "Рассылки",
    icon: IconMailings,
    external: false,
    match: (p) => p.startsWith("/mailings"),
  },
  {
    id: "content",
    moduleId: "content",
    href: "https://hub.worldcashbox.ru",
    label: "Контент",
    icon: IconContent,
    external: true,
  },
  {
    id: "board",
    moduleId: "board",
    href: "/tasks",
    label: "Задачи",
    icon: IconBoard,
    external: false,
    match: (p) => p.startsWith("/tasks") || p.startsWith("/board"),
  },
  {
    id: "site",
    moduleId: "site",
    href: "https://worldcashbox.ru/admin",
    label: "Сайт",
    icon: IconSite,
    external: true,
  },
  {
    id: "chat",
    moduleId: "chat",
    href: "https://chat.worldcashbox.ru",
    label: "Чат",
    icon: IconChat,
    external: true,
  },
  {
    id: "finance",
    href: "/finance",
    label: "Финансы",
    icon: IconFinance,
    external: false,
    adminOnly: true,
    match: (p) => p.startsWith("/finance"),
  },
  {
    id: "users",
    href: "/users",
    label: "Люди",
    icon: IconPeople,
    external: false,
    adminOnly: true,
    match: (p) => p.startsWith("/users"),
  },
  {
    id: "partner-leads",
    href: "/partner-leads",
    label: "Заявки",
    icon: IconLeads,
    external: false,
    adminOnly: true,
    match: (p) => p.startsWith("/partner-leads"),
  },
  {
    id: "audit",
    href: "/audit",
    label: "Журнал",
    icon: IconAudit,
    external: false,
    adminOnly: true,
    match: (p) => p.startsWith("/audit"),
  },
];

function titleFromPath(pathname: string): string {
  if (pathname.startsWith("/profile")) return "Профиль";
  const hit = NAV.find((item) => !item.external && item.match?.(pathname));
  return hit?.label ?? "";
}

type ShellProps = {
  children: React.ReactNode;
  /** Override topbar title (entity name on detail pages). */
  title?: string;
  /** Extra controls in the topbar (e.g. view switcher). */
  topbarExtra?: React.ReactNode;
  userName?: string;
  userModules?: string[];
  userRole?: string;
};

export function Shell({
  children,
  title,
  topbarExtra,
  userName,
  userModules,
  userRole,
}: ShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarMode, setSidebarMode] = useState<SidebarMode>("pinned");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [openedByButton, setOpenedByButton] = useState(false);
  const [modules, setModules] = useState<string[] | undefined>(userModules);
  const [role, setRole] = useState<string | undefined>(userRole);
  const [displayName, setDisplayName] = useState<string | undefined>(userName);

  const overlay = sidebarMode !== "pinned";
  const navVisible = sidebarMode === "pinned" || sidebarOpen;
  const showRail = sidebarMode === "hover" && !sidebarOpen;
  const showBackdrop = overlay && sidebarOpen && (sidebarMode === "manual" || openedByButton);
  const pageTitle = (title ?? titleFromPath(pathname)).trim();

  useLayoutEffect(() => {
    const mode = readSidebarMode();
    setSidebarMode(mode);
    document.documentElement.setAttribute("data-sidebar", mode);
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
    setMobileOpen(false);
    setSidebarOpen(false);
    setOpenedByButton(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileOpen && !(overlay && sidebarOpen)) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (mobileOpen) setMobileOpen(false);
      if (overlay && sidebarOpen) closeOverlay();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen, overlay, sidebarOpen]);

  function setMode(mode: SidebarMode) {
    setSidebarMode(mode);
    setSidebarOpen(false);
    setOpenedByButton(false);
    writeSidebarMode(mode);
  }

  function openOverlay(by: "hover" | "button") {
    setSidebarOpen(true);
    setOpenedByButton(by === "button");
  }

  function closeOverlay() {
    setSidebarOpen(false);
    setOpenedByButton(false);
  }

  function onMenuClick() {
    if (typeof window !== "undefined" && window.matchMedia("(max-width: 800px)").matches) {
      setMobileOpen((v) => !v);
      return;
    }
    if (sidebarMode === "pinned") {
      document.getElementById("office-sidebar")?.querySelector<HTMLElement>("a,button")?.focus();
      return;
    }
    if (sidebarOpen) closeOverlay();
    else openOverlay("button");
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
    setMobileOpen(false);
    if (overlay) closeOverlay();
  }

  const allowed = modules ?? null;
  const visibleNav = NAV.filter((item) => {
    if (item.adminOnly && role !== "admin") return false;
    if (!item.moduleId) return true;
    if (!allowed) return true;
    return allowed.includes(item.moduleId);
  });

  const menuExpanded = mobileOpen || (overlay ? sidebarOpen : true);

  const nav = (
    <nav className="side-nav" aria-label="Модули">
      <ul className="side-nav__list">
        {visibleNav.map((item) => {
          const active = !item.external && item.match ? item.match(pathname) : false;
          const className = `side-nav__link${active ? " is-active" : ""}${
            item.external ? " is-external" : ""
          }`;
          const Icon = item.icon;
          const body = (
            <>
              <span className="side-nav__icon">
                <Icon size={18} />
              </span>
              <span className="side-nav__label">{item.label}</span>
              {item.external ? (
                <span className="side-nav__external" title="Откроется в новой вкладке">
                  <IconExternal size={13} />
                </span>
              ) : null}
            </>
          );
          if (item.external) {
            return (
              <li key={item.id}>
                <a
                  className={className}
                  href={item.href}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`${item.label}, откроется в новой вкладке`}
                  onClick={() => onNavClick(item)}
                >
                  {body}
                </a>
              </li>
            );
          }
          return (
            <li key={item.id}>
              <Link className={className} href={item.href} onClick={() => onNavClick(item)}>
                {body}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );

  const modeSwitcher = (
    <div className="sidebar-modes" role="radiogroup" aria-label="Режим навигации">
      {MODE_ORDER.map((mode) => {
        const active = sidebarMode === mode;
        const label = MODE_META[mode].label;
        return (
          <button
            key={mode}
            type="button"
            className={`sidebar-mode${active ? " is-active" : ""}`}
            role="radio"
            aria-checked={active}
            aria-label={label}
            title={label}
            onClick={() => setMode(mode)}
          >
            <span className="sidebar-mode__icon" aria-hidden>
              {mode === "pinned" ? (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M15 4.75v4.2l2.7 2.7V14H6.3v-2.35L9 8.95V4.75"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinejoin="round"
                  />
                  <path d="M12 14v5.25" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                </svg>
              ) : mode === "hover" ? (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M4 5.5h8.5A2.5 2.5 0 0 1 15 8v8a2.5 2.5 0 0 1-2.5 2.5H4"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M18.5 8.5c1.4 1.2 2.2 2.7 2.2 4.3s-.8 3.1-2.2 4.3"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  />
                  <path
                    d="M16.4 10.2c.85.75 1.35 1.7 1.35 2.8s-.5 2.05-1.35 2.8"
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
        );
      })}
    </div>
  );

  return (
    <div
      className={[
        "shell",
        mobileOpen ? "is-nav-open" : "",
        `is-sidebar-${sidebarMode}`,
        overlay && sidebarOpen ? "is-sidebar-open" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div
        className="sidebar-host"
        onMouseEnter={() => {
          if (sidebarMode === "hover") openOverlay("hover");
        }}
        onMouseLeave={(e) => {
          if (sidebarMode !== "hover") return;
          if (openedByButton) return;
          const active = document.activeElement;
          if (active && e.currentTarget.contains(active)) return;
          closeOverlay();
        }}
      >
        {showRail ? (
          <button
            type="button"
            className="sidebar-rail"
            aria-label="Показать навигацию"
            aria-expanded={sidebarOpen}
            aria-controls="office-sidebar"
            onFocus={() => openOverlay("hover")}
            onClick={() => openOverlay("button")}
          />
        ) : null}

        <aside
          id="office-sidebar"
          className="sidebar"
          aria-label="Навигация офиса"
          aria-hidden={overlay && !navVisible ? true : undefined}
          onFocusCapture={() => {
            if (sidebarMode === "hover") openOverlay("hover");
          }}
          onBlurCapture={(e) => {
            if (sidebarMode !== "hover" || openedByButton) return;
            const next = e.relatedTarget as Node | null;
            if (next && e.currentTarget.contains(next)) return;
            closeOverlay();
          }}
        >
          <div className="sidebar__brand">
            <BrandLockup showOfficeBadge />
          </div>
          {nav}
          <div className="sidebar__foot">{modeSwitcher}</div>
        </aside>
      </div>

      {showBackdrop || mobileOpen ? (
        <button
          type="button"
          className="nav-backdrop"
          aria-label="Закрыть навигацию"
          onClick={() => {
            setMobileOpen(false);
            closeOverlay();
          }}
        />
      ) : null}

      <div className="shell-body">
        <header className="topbar">
          <button
            type="button"
            className="btn menu-toggle"
            aria-expanded={menuExpanded}
            aria-controls={overlay || mobileOpen ? "office-sidebar" : "office-sidebar-drawer"}
            onClick={onMenuClick}
          >
            Меню
          </button>
          {pageTitle ? (
            <h1 className="topbar-title">{pageTitle}</h1>
          ) : (
            <span className="topbar-title topbar-title--spacer" aria-hidden />
          )}
          {topbarExtra ? <div className="topbar-extra">{topbarExtra}</div> : null}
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

      {mobileOpen ? (
        <div
          id="office-sidebar-drawer"
          className="sidebar-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Меню"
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
