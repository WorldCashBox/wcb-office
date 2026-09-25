"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { api, clearLegacyToken } from "@/lib/api";
import { AppShell, type AppShellNavItem } from "@/components/wcb-shell";
import { BrandLockup } from "@/components/BrandLockup";
import { NotificationBell } from "@/components/NotificationBell";
import { ThemeToggle } from "@/components/ThemeToggle";
import {
  IconAnalytics,
  IconAudit,
  IconBoard,
  IconChat,
  IconContent,
  IconFinance,
  IconKnowledge,
  IconLeads,
  IconMailings,
  IconOverview,
  IconPeople,
  IconPlatform,
  IconSite,
} from "@/components/NavIcons";
import { rememberRecent } from "@/lib/recent";

/** Admin nav items kept in DEMO_MODE (roles / people). */
const DEMO_ADMIN_NAV = new Set(["users"]);

function isDemoHost(): boolean {
  if (typeof window === "undefined") return false;
  const host = window.location.hostname.toLowerCase();
  return host === "office.demo.worldcashbox.ru" || host.endsWith(".demo.worldcashbox.ru");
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
  /** WCB platform admin (offerings / subscriptions) */
  platformOnly?: boolean;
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
    id: "sites",
    moduleId: "sites",
    href: "https://sites.worldcashbox.ru",
    label: "Sites",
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
  {
    id: "platform",
    href: "/platform/offerings",
    label: "Платформа",
    icon: IconPlatform,
    external: false,
    adminOnly: true,
    platformOnly: true,
    match: (p) => p.startsWith("/platform"),
  },
];

function titleFromPath(pathname: string, demo = false): string {
  if (pathname.startsWith("/profile")) return "Профиль";
  if (demo && pathname.startsWith("/users")) return "Роли";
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
  const [modules, setModules] = useState<string[] | undefined>(userModules);
  const [role, setRole] = useState<string | undefined>(userRole);
  const [displayName, setDisplayName] = useState<string | undefined>(userName);
  const [orgId, setOrgId] = useState<string | undefined>();
  const [demoMode, setDemoMode] = useState(() => isDemoHost());
  const pageTitle = (title ?? titleFromPath(pathname, demoMode)).trim();

  useEffect(() => {
    if (userModules) setModules(userModules);
    if (userRole) setRole(userRole);
    if (userName) setDisplayName(userName);
  }, [userModules, userRole, userName]);

  useEffect(() => {
    api<{ demo_mode?: boolean }>("/api/v1/auth/public-config")
      .then((cfg) => {
        if (typeof cfg.demo_mode === "boolean") setDemoMode(cfg.demo_mode);
        if (cfg.demo_mode) document.title = "Демо · WorldCashbox Office";
      })
      .catch(() => {
        /* ignore */
      });
  }, []);

  useEffect(() => {
    if (userModules && userRole && userName) {
      api<{ org_id: string }>("/api/v1/auth/me")
        .then((u) => setOrgId(u.org_id))
        .catch(() => {
          /* ignore */
        });
      return;
    }
    api<{ modules: string[]; role: string; name: string; org_id: string }>("/api/v1/auth/me")
      .then((u) => {
        setModules(u.modules);
        setRole(u.role);
        setDisplayName(u.name);
        setOrgId(u.org_id);
      })
      .catch(() => {
        /* page may redirect */
      });
  }, [userModules, userRole, userName]);

  async function logout() {
    try {
      await api("/api/v1/auth/logout", { method: "POST" });
    } catch {
      /* ignore */
    }
    clearLegacyToken();
    router.replace("/login");
  }

  const allowed = modules ?? null;
  const visibleNav = NAV.filter((item) => {
    if (item.adminOnly) {
      if (role !== "admin") return false;
      if (demoMode && !DEMO_ADMIN_NAV.has(item.id)) return false;
    }
    if (item.platformOnly) {
      if (orgId !== "wcb") return false;
    }
    if (!item.moduleId) return true;
    if (!allowed) return false;
    return allowed.includes(item.moduleId);
  });

  function navLabel(item: NavItem): string {
    if (demoMode && item.id === "users") return "Роли";
    return item.label;
  }

  const navItems: AppShellNavItem[] = visibleNav.map((item) => {
    const label = navLabel(item);
    const Icon = item.icon;
    return {
      id: item.id,
      label,
      href: item.href,
      external: item.external,
      active: !item.external && item.match ? item.match(pathname) : false,
      icon: <Icon size={18} />,
      onSelect: () => {
        rememberRecent({
          id: item.id,
          label,
          href: item.href,
          external: item.external,
        });
      },
    };
  });

  // Prefer Next Link for internal routes without forking AppShell.
  // AppShell uses <a href>; Next App Router still handles same-origin navigation.

  return (
    <AppShell
      className={demoMode ? "shell--demo" : ""}
      brand={<BrandLockup showOfficeBadge />}
      nav={navItems}
      title={pageTitle}
      topbarExtra={topbarExtra}
      sidebarStorageKey="wcb_office_sidebar_mode"
      sidebarLabel="Навигация офиса"
      topbarEnd={
        <>
          {demoMode ? (
            <span className="demo-badge" title="Учебные данные · не для реальной работы">
              Демо
            </span>
          ) : null}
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
        </>
      }
    >
      {children}
    </AppShell>
  );
}
