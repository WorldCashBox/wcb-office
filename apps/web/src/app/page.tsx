"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Shell } from "@/components/Shell";
import { api, ModuleItem, User } from "@/lib/api";
import { readRecent, rememberRecent, RecentItem } from "@/lib/recent";

const LOCAL_MODULES: Record<string, string> = {
  knowledge: "/kb",
  analytics: "/analytics",
  mailings: "/mailings",
  board: "/tasks",
};

function moduleHref(m: ModuleItem) {
  if (LOCAL_MODULES[m.id]) return LOCAL_MODULES[m.id];
  return m.base_url + (m.menu_path === "/" ? "" : m.menu_path);
}

function isExternal(m: ModuleItem) {
  return !(m.id in LOCAL_MODULES);
}

export default function HomePage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [modules, setModules] = useState<ModuleItem[]>([]);
  const [recent, setRecent] = useState<RecentItem[]>([]);
  const [q, setQ] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setRecent(readRecent());
    Promise.all([api<User>("/api/v1/auth/me"), api<ModuleItem[]>("/api/v1/modules")])
      .then(([u, m]) => {
        setUser(u);
        setModules(m);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  function openModule(m: ModuleItem) {
    const href = moduleHref(m);
    const external = isExternal(m);
    rememberRecent({
      id: m.id,
      label: m.name,
      href,
      external,
    });
    setRecent(readRecent());
    if (external) {
      window.open(href, "_blank", "noopener,noreferrer");
    } else {
      router.push(href);
    }
  }

  function onSearch(e: FormEvent) {
    e.preventDefault();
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

  return (
    <Shell userName={user?.name}>
      <div className="dash">
        <p className="dash-hello">
          {hello}
          {greetName ? `, ${greetName}` : ""}
        </p>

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

        {error ? <p className="error">{error}</p> : null}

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
                <button type="button" className="dash-row" onClick={() => openModule(m)}>
                  <span className="dash-row__main">
                    <span className="dash-row__title">{m.name}</span>
                    <span className="dash-row__desc">{m.description || m.base_url}</span>
                  </span>
                  <span className="dash-row__action">{isExternal(m) ? "Открыть" : "Перейти"}</span>
                </button>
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
