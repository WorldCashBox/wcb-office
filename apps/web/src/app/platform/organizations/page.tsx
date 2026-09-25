"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { PlatformDenied, PlatformTabs, isPlatformAdmin } from "@/components/platform/PlatformChrome";
import { api, User } from "@/lib/api";

type Subscription = {
  id: string;
  organization_id: string;
  offering_id: string | null;
  status: string;
  source: string;
};

type PlatformOrg = {
  id: string;
  slug: string | null;
  name: string;
  status: string;
  entitlements_version: number;
  subscription: Subscription | null;
};

export default function PlatformOrganizationsPage() {
  const [me, setMe] = useState<User | null>(null);
  const [orgs, setOrgs] = useState<PlatformOrg[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");

  const allowed = isPlatformAdmin(me);

  const load = useCallback(async () => {
    setError("");
    try {
      const user = await api<User>("/api/v1/auth/me");
      setMe(user);
      if (user.role !== "admin" || user.org_id !== "wcb") {
        setLoading(false);
        return;
      }
      const rows = await api<PlatformOrg[]>("/api/v1/platform/organizations");
      setOrgs(rows);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка загрузки");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = orgs.filter((o) => {
    const needle = q.trim().toLowerCase();
    if (!needle) return true;
    return (
      o.name.toLowerCase().includes(needle) ||
      (o.slug || "").toLowerCase().includes(needle) ||
      o.id.toLowerCase().includes(needle)
    );
  });

  return (
    <Shell title="Платформа">
      <div className="platform">
        <PlatformTabs />
        {loading ? (
          <p className="muted">Загрузка…</p>
        ) : !allowed ? (
          <PlatformDenied />
        ) : (
          <>
            {error ? <p className="error" role="alert">{error}</p> : null}
            <div className="platform-toolbar">
              <label className="field platform-search">
                <span>Поиск</span>
                <input
                  className="input"
                  placeholder="Имя или slug"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
              </label>
            </div>
            <div className="platform-table-wrap">
              <table className="platform-table">
                <thead>
                  <tr>
                    <th>Организация</th>
                    <th>Статус</th>
                    <th>Подписка</th>
                    <th>Версия</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((o) => (
                    <tr key={o.id}>
                      <td>
                        <strong>{o.name}</strong>
                        <div className="muted platform-sub">{o.slug || o.id}</div>
                      </td>
                      <td>{o.status}</td>
                      <td>
                        {o.subscription
                          ? `${o.subscription.status} (${o.subscription.source})`
                          : "—"}
                      </td>
                      <td className="platform-num">{o.entitlements_version}</td>
                      <td>
                        <Link className="btn btn-ghost" href={`/platform/organizations/${o.id}`}>
                          Открыть
                        </Link>
                      </td>
                    </tr>
                  ))}
                  {!filtered.length ? (
                    <tr>
                      <td colSpan={5} className="muted">
                        Организаций не найдено.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Shell>
  );
}
