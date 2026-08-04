"use client";

import { useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { api, ModuleItem, User, getToken } from "@/lib/api";

const SKU_LABEL: Record<string, string> = {
  sellable: "модуль",
  internal: "внутр.",
  internal_only: "только офис",
};

export default function HomePage() {
  const [user, setUser] = useState<User | null>(null);
  const [modules, setModules] = useState<ModuleItem[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!getToken()) {
      window.location.href = "/login";
      return;
    }
    Promise.all([api<User>("/api/v1/auth/me"), api<ModuleItem[]>("/api/v1/modules")])
      .then(([u, m]) => {
        setUser(u);
        setModules(m);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <Shell userName={user?.name}>
      <h1 className="page-title">Офис</h1>
      <p className="page-lead">Выберите модуль — один вход для всей команды.</p>
      {error ? <p className="error">{error}</p> : null}
      {loading && !modules.length ? <p className="empty-hint">Загружаем модули…</p> : null}
      {!loading && !error && modules.length === 0 ? (
        <p className="empty-hint">Модули пока не подключены.</p>
      ) : null}
      <div className="tiles">
        {modules.map((m, i) => {
          const href = m.id === "knowledge" ? "/kb" : m.base_url + (m.menu_path === "/" ? "" : m.menu_path);
          const external = m.id !== "knowledge";
          return (
            <a
              key={m.id}
              className="tile"
              href={href}
              style={{ ["--tile-delay" as string]: `${i * 60}ms` }}
              {...(external ? { target: "_blank", rel: "noreferrer" } : {})}
            >
              <h2>{m.name}</h2>
              <p>{m.description || m.base_url}</p>
              <div className="tile-meta">
                <span className="sku">{SKU_LABEL[m.sku] || m.sku}</span>
                <span className="tile-go">{external ? "Открыть ↗" : "Перейти →"}</span>
              </div>
            </a>
          );
        })}
      </div>
    </Shell>
  );
}
