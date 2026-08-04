"use client";

import { useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { api, ModuleItem, User, getToken } from "@/lib/api";

export default function HomePage() {
  const [user, setUser] = useState<User | null>(null);
  const [modules, setModules] = useState<ModuleItem[]>([]);
  const [error, setError] = useState("");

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
      .catch((e) => setError(e.message));
  }, []);

  return (
    <Shell userName={user?.name}>
      <h1 style={{ marginBottom: "0.25rem" }}>Офис</h1>
      <p className="muted">Единая точка входа в модули WorldCashBox</p>
      {error ? <p className="error">{error}</p> : null}
      <div className="tiles">
        {modules.map((m) => {
          const href = m.id === "knowledge" ? "/kb" : m.base_url + (m.menu_path === "/" ? "" : m.menu_path);
          const external = m.id !== "knowledge";
          return (
            <a
              key={m.id}
              className="tile"
              href={href}
              {...(external ? { target: "_blank", rel: "noreferrer" } : {})}
            >
              <h2>{m.name}</h2>
              <p>{m.description || m.base_url}</p>
              <span className="sku">{m.sku}</span>
            </a>
          );
        })}
      </div>
    </Shell>
  );
}
