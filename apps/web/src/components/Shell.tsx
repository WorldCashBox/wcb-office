"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { api, clearLegacyToken, SessionError, type User } from "@/lib/api";
import { usePinnedNav } from "./usePinnedNav";
import { PreviewShell } from "@/components/PreviewShell";
import { readOfficeInterface, readOfficePreference, type InterfaceAccount } from "@/lib/office-interface";
import { topbarGivenName } from "@/lib/displayName";
import {
  AppShell,
  TopbarAccount,
  type AppShellLinkProps,
  type AppShellNavItem,
} from "@/components/wcb-shell";
import { BrandLockup } from "@/components/BrandLockup";
import { NotificationBell } from "@/components/NotificationBell";
import { FeedbackWidget } from "@/components/FeedbackWidget";
import {
  IconAnalytics,
  IconAudit,
  IconBoard,
  IconChat,
  IconDeals,
  IconDesk,
  IconClients,
  IconContent,
  IconFinance,
  IconKnowledge,
  IconLeads,
  IconMailings,
  IconMessages,
  IconOverview,
  IconPeople,
  IconPlatform,
  IconProfile,
  IconServer,
  IconSite,
} from "@/components/NavIcons";
import { rememberRecent } from "@/lib/recent";
import { isAdminRole } from "@/lib/roles";
import { DEPARTMENT_STORAGE_KEY } from "@/lib/tasks/api";
import type { Workspace } from "@/lib/workspaces";
import { Select } from "@/components/Select";
import { GlobalSearch } from "@/components/GlobalSearch";

function SoftLink({ href, className, children, onClick, ...rest }: AppShellLinkProps) {
  return (
    <Link href={href} className={className} onClick={onClick} {...rest}>
      {children}
      {href === "/sbis-msa" ? (
        <span className="side-nav__external" title="Открыть модуль в этой вкладке" aria-hidden="true">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none">
            <path
              d="M14 5h5v5M19 5l-9 9M10 5H6.5A1.5 1.5 0 0 0 5 6.5v11A1.5 1.5 0 0 0 6.5 19h11a1.5 1.5 0 0 0 1.5-1.5V14"
              stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"
            />
          </svg>
        </span>
      ) : null}
    </Link>
  );
}

/** Admin nav items kept in DEMO_MODE (roles / people). */
const DEMO_ADMIN_NAV = new Set(["users"]);

function isDemoHost(): boolean {
  if (typeof window === "undefined") return false;
  const host = window.location.hostname.toLowerCase();
  return host === "office.demo.worldcashbox.ru" || host.endsWith(".demo.worldcashbox.ru");
}

type NavIcon = (props?: { size?: number; className?: string }) => React.ReactElement;

const MESSAGES_POLL_MS = 8_000;
const HELP_URL = "https://help.worldcashbox.ru/";
/** Dispatched by the messages page after reading a thread so the badge updates at once. */
export const MESSAGES_CHANGED_EVENT = "office:messages-changed";
/** Dispatched by the requests page after a request is taken or closed so the badge updates at once. */
export const REQUESTS_CHANGED_EVENT = "office:requests-changed";

type NavItem = {
  id: string;
  href: string;
  label: string;
  icon: NavIcon;
  external: boolean;
  moduleId?: string;
  adminOnly?: boolean;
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
    id: "help",
    moduleId: "help",
    href: "https://help.worldcashbox.ru",
    label: "WCB Help",
    icon: IconKnowledge,
    external: true,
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
    id: "sbis-msa",
    moduleId: "sbis-msa",
    href: "/sbis-msa",
    label: "Аналитика СБИС",
    icon: IconAnalytics,
    external: false,
    match: (p) => p.startsWith("/sbis-msa"),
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
    label: "Пульс",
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
    id: "desk",
    href: "/desk",
    label: "CRM",
    icon: IconDesk,
    external: false,
    match: (p) => p.startsWith("/desk"),
  },
  {
    id: "clients",
    moduleId: "clients",
    href: "/clients",
    label: "Клиенты",
    icon: IconClients,
    external: false,
    match: (p) => p.startsWith("/clients"),
  },
  {
    id: "chatbots",
    moduleId: "sites",
    adminOnly: true,
    href: "/chatbots",
    label: "Чат-боты",
    icon: IconChat,
    external: false,
    match: (p) => p.startsWith("/chatbots"),
  },
  {
    id: "requests",
    moduleId: "requests",
    href: "/requests",
    label: "Заявки",
    icon: IconLeads,
    external: false,
    match: (p) => p.startsWith("/requests"),
  },
  {
    id: "products",
    moduleId: "products",
    href: "/products",
    label: "Товары",
    icon: IconDeals,
    external: false,
    match: (p) => p.startsWith("/products"),
  },
  {
    id: "messages",
    href: "/messages",
    label: "Сообщения",
    icon: IconMessages,
    external: false,
    match: (p) => p.startsWith("/messages"),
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
    platformOnly: true,
    match: (p) => p.startsWith("/finance"),
  },
  {
    id: "users",
    href: "/users",
    label: "Люди",
    icon: IconPeople,
    external: false,
    adminOnly: true,
    match: (p) => p.startsWith("/users") || p.startsWith("/roles"),
  },
  {
    id: "partner-leads",
    href: "/partner-leads",
    label: "Партнёрские заявки",
    icon: IconLeads,
    external: false,
    adminOnly: true,
    platformOnly: true,
    match: (p) => p.startsWith("/partner-leads"),
  },
  {
    id: "audit",
    href: "/audit",
    label: "Журнал",
    icon: IconAudit,
    external: false,
    adminOnly: true,
    platformOnly: true,
    match: (p) => p.startsWith("/audit"),
  },
  {
    id: "infra",
    href: "/infra",
    label: "Сервер",
    icon: IconServer,
    external: false,
    adminOnly: true,
    platformOnly: true,
    match: (p) => p.startsWith("/infra"),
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
  {
    id: "profile",
    href: "/profile",
    label: "Профиль",
    icon: IconProfile,
    external: false,
    match: (p) => p.startsWith("/profile"),
  },
];

function titleFromPath(pathname: string, demo = false): string {
  if (pathname.startsWith("/profile")) return "Профиль";
  if (demo && pathname.startsWith("/users")) return "Роли";
  const hit = NAV.find((item) => !item.external && item.match?.(pathname));
  return hit?.label ?? "";
}

type ShellChrome = {
  title?: string;
  topbarExtra?: ReactNode;
  userName?: string;
  userModules?: string[];
  userRole?: string;
};

type ShellChromeApi = {
  setChrome: (chrome: ShellChrome) => void;
};

const ShellChromeContext = createContext<ShellChromeApi | null>(null);

type ShellProps = {
  children: ReactNode;
  /** Override topbar title (entity name on detail pages). */
  title?: string;
  /** Extra controls in the topbar (e.g. view switcher). */
  topbarExtra?: ReactNode;
  userName?: string;
  userModules?: string[];
  userRole?: string;
};

/** Nested Shell inside persistent layout: only pushes chrome, does not remount AppShell. */
function ShellNest({
  children,
  title,
  topbarExtra,
  userName,
  userModules,
  userRole,
  setChrome,
}: ShellProps & { setChrome: (chrome: ShellChrome) => void }) {
  useLayoutEffect(() => {
    setChrome({ title, topbarExtra, userName, userModules, userRole });
  }, [title, topbarExtra, userName, userModules, userRole, setChrome]);

  useEffect(() => {
    return () => setChrome({});
  }, [setChrome]);

  return <>{children}</>;
}

function ShellRoot({
  children,
  title,
  topbarExtra,
  userName,
  userModules,
  userRole,
}: ShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [chrome, setChromeState] = useState<ShellChrome>({});
  const setChrome = useCallback((next: ShellChrome) => {
    setChromeState(next);
  }, []);

  const effectiveTitle = title ?? chrome.title;
  const effectiveExtra = topbarExtra ?? chrome.topbarExtra;
  const effectiveUserName = userName ?? chrome.userName;
  const effectiveModules = userModules ?? chrome.userModules;
  const effectiveRole = userRole ?? chrome.userRole;

  const [modules, setModules] = useState<string[] | undefined>(effectiveModules);
  const [role, setRole] = useState<string | undefined>(effectiveRole);
  const [displayName, setDisplayName] = useState<string | undefined>(() =>
    effectiveUserName ? topbarGivenName({ name: effectiveUserName }) : undefined,
  );
  const [account, setAccount] = useState<InterfaceAccount | null>(null);
  const [orgId, setOrgId] = useState<string | undefined>();
  const [demoMode, setDemoMode] = useState(() => isDemoHost());
  /** /me 503/network: keep cookies, offer retry (not login redirect). */
  const [authUnavailable, setAuthUnavailable] = useState(false);
  const [meRetryNonce, setMeRetryNonce] = useState(0);
  const [messagesUnread, setMessagesUnread] = useState(0);
  const [requestsUnread, setRequestsUnread] = useState(0);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [workspaceBusy, setWorkspaceBusy] = useState(false);
  const [workspaceError, setWorkspaceError] = useState("");
  useEffect(() => {
    let cancelled = false;
    const refresh = () => api<Workspace>("/api/v1/workspaces/current").then(w => {
      if (!cancelled) setWorkspace(w);
    }).catch(() => { if (!cancelled) setWorkspaceError("Не удалось загрузить рабочее место"); });
    refresh(); window.addEventListener("office:workspace-changed", refresh);
    return () => { cancelled = true; window.removeEventListener("office:workspace-changed", refresh); };
  }, [orgId]);
  async function selectWorkspace(key: string) {
    setWorkspaceBusy(true); setWorkspaceError("");
    try {
      const next = await api<Workspace>("/api/v1/workspaces/current", { method: "PUT", body: JSON.stringify({ role: key }) });
      window.sessionStorage.removeItem(DEPARTMENT_STORAGE_KEY);
      setWorkspace(next);
      window.dispatchEvent(new Event("office:workspace-changed"));
      const target = new URL(next.defaults.home, window.location.origin);
      if (target.pathname === "/tasks") target.searchParams.set("view", next.defaults.tasks_view);
      router.push(target.pathname + target.search);
    } catch (e) { setWorkspaceError(e instanceof Error ? e.message : "Не удалось сменить рабочее место"); }
    finally { setWorkspaceBusy(false); }
  }
  useEffect(() => {
    if (pathname !== "/tasks" || !workspace?.active_role) return;
    const params = new URLSearchParams(window.location.search);
    if (params.has("view")) return;
    params.set("view", workspace.defaults.tasks_view);
    router.replace(`/tasks?${params}`, { scroll: false });
  }, [pathname, workspace, router]);
  const pageTitle = (effectiveTitle ?? titleFromPath(pathname, demoMode)).trim();

  useEffect(() => {
    if (effectiveModules) setModules(effectiveModules);
    if (effectiveRole) setRole(effectiveRole);
  }, [effectiveModules, effectiveRole]);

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
    let cancelled = false;
    setAuthUnavailable(false);
    api<User>("/api/v1/auth/me")
      .then((u) => {
        if (cancelled) return;
        if (!effectiveModules) setModules(u.modules);
        if (!effectiveRole) setRole(u.role);
        setDisplayName(topbarGivenName(u) || undefined);
        setOrgId(u.org_id);
        setAccount({ id: u.id, org_id: u.org_id });
        setAuthUnavailable(false);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof SessionError && err.kind === "office_unavailable") {
          setAuthUnavailable(true);
          return;
        }
        /* unauthorized redirects via transport; keep prop-derived short name if any */
        if (effectiveUserName) setDisplayName(topbarGivenName({ name: effectiveUserName }));
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveModules, effectiveRole, effectiveUserName, meRetryNonce]);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      if (document.hidden) return;
      api<{ count: number }>("/api/v1/messages/unread-count", { skipAuthRedirect: true })
        .then((r) => {
          if (!cancelled) setMessagesUnread(r.count);
        })
        .catch(() => {
          /* keep last count */
        });
    };
    refresh();
    const timer = window.setInterval(refresh, MESSAGES_POLL_MS);
    window.addEventListener(MESSAGES_CHANGED_EVENT, refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener(MESSAGES_CHANGED_EVENT, refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      if (document.hidden) return;
      api<{ count: number }>("/api/v1/requests/unread-count", { skipAuthRedirect: true })
        .then((r) => {
          if (!cancelled) setRequestsUnread(r.count);
        })
        .catch(() => {
          /* keep last count */
        });
    };
    refresh();
    const timer = window.setInterval(refresh, MESSAGES_POLL_MS);
    window.addEventListener(REQUESTS_CHANGED_EVENT, refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener(REQUESTS_CHANGED_EVENT, refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  async function logout() {
    try {
      await api("/api/v1/auth/logout", { method: "POST" });
    } catch (err) {
      window.alert(
        err instanceof SessionError && err.kind === "office_unavailable"
          ? "Офис временно недоступен — выход на сервере не подтверждён. Повторите выход позже."
          : "Не удалось завершить сессию. Повторите выход.",
      );
      return;
    }
    clearLegacyToken();
    router.replace("/login");
  }

  const allowed = modules ?? null;
  const visibleNav = NAV.filter((item) => {
    if (item.adminOnly) {
      if (workspace?.active_role && !workspace.roles.find(r => r.key === workspace.active_role)?.full_access) return false;
      if (!isAdminRole(role)) return false;
      if (demoMode && !DEMO_ADMIN_NAV.has(item.id)) return false;
    }
    if (item.platformOnly) {
      if (orgId !== "wcb") return false;
    }
    if (!item.moduleId) return true;
    if (workspace?.active_role && !workspace.visible_modules.includes(item.moduleId)) return false;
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
      badge:
        item.id === "messages" && messagesUnread > 0
          ? messagesUnread > 99
            ? "99+"
            : messagesUnread
          : item.id === "requests" && requestsUnread > 0
            ? requestsUnread > 99
              ? "99+"
              : requestsUnread
            : undefined,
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

  const classicGroups = usePinnedNav(account, navItems);

  if (authUnavailable) {
    return (
      <div className="shell-auth-unavailable" style={{ padding: "2rem", margin: "auto", maxWidth: 32 + "rem" }}>
        <p>
          Офис временно недоступен. Сессия не сброшена.{" "}
          <button type="button" className="btn btn-ghost" onClick={() => setMeRetryNonce((n) => n + 1)}>
            Повторить подключение
          </button>
        </p>
      </div>
    );
  }

  const accountControls = <>
    {workspace && workspace.roles.length > 0 && <Select
      aria-label="Рабочее место" value={workspace.active_role || ""}
      options={workspace.roles.map(r => ({ value: r.key, label: r.title, disabled: workspaceBusy }))}
      onChange={key => { if (!workspaceBusy) void selectWorkspace(key); }}
    />}
    {workspaceError && <span role="alert">{workspaceError}</span>}
    <NotificationBell />
  </>;
  const globalSearch = <GlobalSearch nav={navItems.filter((item) => item.href).map((item) => ({
    id: item.id,
    label: item.label,
    href: item.href!,
    external: item.external,
  }))} />;
  const profile = navItems.find(item => item.id === "profile");
  if (readOfficeInterface(account) === "preview") {
    return (
      <ShellChromeContext.Provider value={{ setChrome }}>
        <PreviewShell nav={navItems} title={pageTitle} extras={effectiveExtra}
          accountControls={accountControls} name={displayName} onLogout={logout} demo={demoMode} motion={account !== null && readOfficePreference(account, "motion") !== false}>
          {children}
        </PreviewShell>
        <FeedbackWidget />
      </ShellChromeContext.Provider>
    );
  }

  return (
    <ShellChromeContext.Provider value={{ setChrome }}>
      <AppShell
        className={demoMode ? "office-classic shell--demo" : "office-classic"}
        brand={<BrandLockup showOfficeBadge />}
        nav={navItems}
        navGroups={classicGroups}
        footerItem={profile && { ...profile, label: "Настройки", href: "/profile#office-interface" }}
        title={pageTitle}
        topbarExtra={effectiveExtra}
        themeStorageKey="wcb_office_theme"
        sidebarStorageKey="wcb_office_sidebar_mode"
        sidebarLabel="Навигация офиса"
        linkComponent={SoftLink}
        topbarEnd={
          <TopbarAccount
            displayName={displayName}
            profileHref="/profile"
            profileActive={pathname.startsWith("/profile")}
            onLogout={logout}
            leading={
              demoMode ? (
                <span className="demo-badge" title="Учебные данные · не для реальной работы">
                  Демо
                </span>
              ) : null
            }
            extra={<><a href={HELP_URL} target="_blank" rel="noreferrer" aria-label="Открыть справку WCB Help" title="Открыть справку WCB Help" className="topbar-help-link">?</a>{globalSearch}{accountControls}</>}
          />
        }
      >
        {children}
      </AppShell>
      <FeedbackWidget />
    </ShellChromeContext.Provider>
  );
}

/**
 * App chrome. When rendered inside a persistent layout Shell, nested instances
 * only update title / topbar / user props — AppShell stays mounted.
 */
export function Shell(props: ShellProps) {
  const parent = useContext(ShellChromeContext);
  if (parent) {
    return <ShellNest {...props} setChrome={parent.setChrome} />;
  }
  return <ShellRoot {...props} />;
}
