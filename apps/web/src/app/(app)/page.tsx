"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { OfficeOverview } from "@/components/OfficeOverview";
import { readOfficeInterface } from "@/lib/office-interface";
import { Shell } from "@/components/Shell";
import { api, ModuleItem, User } from "@/lib/api";
import { hasModule } from "@/lib/org-gates";
import { tasksFetch } from "@/lib/tasks/api";
import type { BoardData } from "@/lib/tasks/types";
import { formatDueDate, overdueCardsFor } from "@/lib/tasks/utils";
import { readRecent, rememberRecent, RecentItem } from "@/lib/recent";

const LOCAL_MODULES: Record<string, string> = {
  knowledge: "/kb",
  analytics: "/analytics",
  mailings: "/mailings",
  board: "/tasks",
  "sbis-msa": "/sbis-msa",
};

/** Nav/ops paths that must not surface for non-wcb orgs (even via «Недавнее»). */
const WCB_ONLY_RECENT_PREFIXES = [
  "/kb",
  "/finance",
  "/partner-leads",
  "/audit",
  "/analytics",
  "/mailings",
  "/platform",
];

function moduleHref(m: ModuleItem) {
  if (LOCAL_MODULES[m.id]) return LOCAL_MODULES[m.id];
  return m.base_url + (m.menu_path === "/" ? "" : m.menu_path);
}

function isExternal(m: ModuleItem) {
  return !(m.id in LOCAL_MODULES);
}

function overviewModuleLink(module: ModuleItem) {
  return { id: module.id, label: module.name, href: moduleHref(module), external: isExternal(module) };
}

function recentAllowed(item: RecentItem, orgId: string, moduleIds: Set<string>) {
  if (orgId === "wcb") return true;
  const href = (item.href || "").trim();
  if (WCB_ONLY_RECENT_PREFIXES.some((p) => href === p || href.startsWith(`${p}/`) || href.startsWith(`${p}?`))) {
    return false;
  }
  if (item.id && LOCAL_MODULES[item.id] && !moduleIds.has(item.id)) {
    return false;
  }
  return true;
}

export default function HomePage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [modules, setModules] = useState<ModuleItem[]>([]);
  const [recent, setRecent] = useState<RecentItem[]>([]);
  const [q, setQ] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [overdue, setOverdue] = useState<{ id: string; title: string; dueDate: string | null }[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    api<User>("/api/v1/auth/me", { signal })
      .then(async (u) => {
        if (signal.aborted) return;
        setUser(u);
        if (readOfficeInterface(u) === "preview") return;
        const modules = await api<ModuleItem[]>("/api/v1/modules", { signal });
        if (signal.aborted) return;
        setModules(modules);
        const ids = new Set(modules.map((module) => module.id));
        setRecent(readRecent().filter((item) => recentAllowed(item, u.org_id.trim(), ids)));
      })
      .catch((error) => { if (!signal.aborted) setError(error.message); })
      .finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  // Просрочки текущего пользователя; недоступность Задач не должна ломать главную.
  useEffect(() => {
    if (!user || readOfficeInterface(user) === "preview" || !hasModule(user, "board")) return;
    let cancelled = false;
    tasksFetch("boards/current")
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as BoardData;
        const columns = (data.columns ?? []).map((c) => ({
          ...c,
          cards: (c.cards ?? []).map((card) => ({ ...card, assignees: card.assignees ?? [] })),
        }));
        if (!cancelled) setOverdue(overdueCardsFor(columns, user.id));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user]);

  const moduleIds = useMemo(() => new Set(modules.map((m) => m.id)), [modules]);
  const canUseKnowledge = moduleIds.has("knowledge");

  function trackModule(m: ModuleItem) {
    const href = moduleHref(m);
    const external = isExternal(m);
    rememberRecent({
      id: m.id,
      label: m.name,
      href,
      external,
    });
    setRecent(readRecent().filter((r) => recentAllowed(r, user?.org_id || "", moduleIds)));
  }

  function openModule(m: ModuleItem) {
    trackModule(m);
    router.push(moduleHref(m));
  }

  function onSearch(e: FormEvent) {
    e.preventDefault();
    if (!canUseKnowledge) return;
    const query = q.trim();
    rememberRecent({
      id: "knowledge",
      label: "База",
      href: "/kb",
      external: false,
    });
    router.push(query ? `/kb?q=${encodeURIComponent(query)}` : "/kb");
  }

  const hour = new Date().getHours();
  const hello = hour < 12 ? "Доброе утро" : hour < 18 ? "Добрый день" : "Добрый вечер";
  const greetName = user?.first_name?.trim() || "";

  if (user && readOfficeInterface(user) === "preview") {
    return (
      <Shell userName={user.name}>
        <OfficeOverview account={user} name={greetName} moduleLink={overviewModuleLink} />
      </Shell>
    );
  }

  return (
    <Shell userName={user?.name}>
      <div className="dash">
        <p className="dash-hello">
          {hello}
          {greetName ? `, ${greetName}` : ""}
        </p>

        {canUseKnowledge ? (
          <form className="dash-search" onSubmit={onSearch} role="search">
            <label className="visually-hidden" htmlFor="dash-q">
              Поиск в техкартах
            </label>
            <input
              id="dash-q"
              className="input"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Найти в базе: Beget, партнёр, бот…"
              autoComplete="off"
            />
            <button className="btn btn-primary" type="submit">
              В базу
            </button>
          </form>
        ) : null}

        {error ? <p className="error">{error}</p> : null}

        {overdue.length > 0 ? (
          <section className="dash-section" aria-labelledby="dash-overdue">
            <h2 id="dash-overdue" className="section-title">
              Просрочено: {overdue.length}
            </h2>
            <ul className="dash-list dash-list--compact">
              {overdue.slice(0, 5).map((c) => (
                <li key={c.id}>
                  <a className="dash-row" href={`/tasks?view=board&card=${encodeURIComponent(c.id)}`}>
                    <span className="dash-row__main">
                      <span className="dash-row__title">{c.title}</span>
                      <span className="dash-row__desc">срок {formatDueDate(c.dueDate) ?? "—"}</span>
                    </span>
                    <span className="dash-row__action">Открыть</span>
                  </a>
                </li>
              ))}
            </ul>
            <p className="empty-hint">
              <a href="/tasks?view=board&filter=my-overdue">
                {overdue.length > 5 ? `Все ${overdue.length} на доске` : "Открыть на доске"}
              </a>
            </p>
          </section>
        ) : null}

        <section className="dash-section" aria-labelledby="dash-modules">
          <h2 id="dash-modules" className="section-title">
            Модули
          </h2>
          {loading && !modules.length ? <p className="empty-hint">Загружаем…</p> : null}
          {!loading && !error && modules.length === 0 ? (
            <p className="empty-hint">Модули пока не подключены.</p>
          ) : null}
          <ul className="dash-list">
            {modules.map((m) => (
              <li key={m.id}>
                {isExternal(m) ? (
                  <a
                    className="dash-row"
                    href={moduleHref(m)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => trackModule(m)}
                  >
                    <span className="dash-row__main">
                      <span className="dash-row__title">{m.name}</span>
                      <span className="dash-row__desc">{m.description || m.base_url}</span>
                    </span>
                    <span className="dash-row__action">Открыть</span>
                  </a>
                ) : (
                  <button type="button" className="dash-row" onClick={() => openModule(m)}>
                    <span className="dash-row__main">
                      <span className="dash-row__title">{m.name}</span>
                      <span className="dash-row__desc">{m.description || m.base_url}</span>
                    </span>
                    <span className="dash-row__action">Перейти</span>
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>

        <section className="dash-section" aria-labelledby="dash-recent">
          <h2 id="dash-recent" className="section-title">
            Недавнее
          </h2>
          {recent.length === 0 ? (
            <p className="empty-hint">Пока пусто — откройте модуль из списка или меню слева.</p>
          ) : (
            <ul className="dash-list dash-list--compact">
              {recent.map((r) => (
                <li key={`${r.id}-${r.at}`}>
                  {r.external ? (
                    <a
                      className="dash-row"
                      href={r.href}
                      target="_blank"
                      rel="noreferrer"
                      onClick={() =>
                        rememberRecent({
                          id: r.id,
                          label: r.label,
                          href: r.href,
                          external: true,
                        })
                      }
                    >
                      <span className="dash-row__main">
                        <span className="dash-row__title">{r.label}</span>
                      </span>
                      <span className="dash-row__action">Открыть</span>
                    </a>
                  ) : (
                    <a
                      className="dash-row"
                      href={r.href}
                      onClick={() =>
                        rememberRecent({
                          id: r.id,
                          label: r.label,
                          href: r.href,
                          external: false,
                        })
                      }
                    >
                      <span className="dash-row__main">
                        <span className="dash-row__title">{r.label}</span>
                      </span>
                      <span className="dash-row__action">Перейти</span>
                    </a>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Shell>
  );
}
