"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Shell } from "@/components/Shell";
import { api, User, getToken } from "@/lib/api";
import { cpTypeLabel, CounterpartyDetail, liveMetaParts, roleLabel } from "@/lib/kb";

const LIVE_PROVIDERS: Record<string, "beget" | "regru" | "wazzup"> = {
  beget: "beget",
  "reg.ru": "regru",
  wazzup: "wazzup",
};

const LIVE_TITLES: Record<string, string> = {
  beget: "Beget",
  regru: "Reg.ru",
  wazzup: "Wazzup",
};

export default function CounterpartyDetailPage() {
  const params = useParams();
  const id = String(params.id || "");
  const [user, setUser] = useState<User | null>(null);
  const [data, setData] = useState<CounterpartyDetail | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    const [u, detail] = await Promise.all([
      api<User>("/api/v1/auth/me"),
      api<CounterpartyDetail>(`/api/v1/knowledge/counterparties/${id}`),
    ]);
    setUser(u);
    setData(detail);
  }, [id]);

  useEffect(() => {
    if (!getToken()) {
      window.location.href = `/login?next=/kb/counterparties/${id}`;
      return;
    }
    load().catch((e) => setError(e.message));
  }, [id, load]);

  useEffect(() => {
    const base = "Техкарты · WorldCashbox Офис";
    document.title = data?.name ? `${data.name} · ${base}` : base;
  }, [data?.name]);

  const providerKey = data ? LIVE_PROVIDERS[data.name.trim().toLowerCase()] : undefined;

  async function refreshLive() {
    if (!providerKey) return;
    setRefreshing(true);
    setError("");
    try {
      await api(`/api/v1/knowledge/integrations/${providerKey}/refresh`, { method: "POST" });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      await load().catch(() => undefined);
    } finally {
      setRefreshing(false);
    }
  }

  const liveItems = (() => {
    const payload = data?.live?.payload;
    if (!payload || typeof payload !== "object") return [] as Array<Record<string, unknown>>;
    const items = (payload as { items?: unknown }).items;
    return Array.isArray(items) ? (items as Array<Record<string, unknown>>) : [];
  })();

  const linkedResourceIds = new Set(
    (data?.links_by_role || []).flatMap((g) => g.items.map((i) => i.resource_id))
  );
  const ownedExtra = (data?.owned_resources || []).filter((r) => !linkedResourceIds.has(r.id));

  const cabinetUrl =
    providerKey === "wazzup"
      ? String((data?.live?.payload as { partner_cabinet?: string } | undefined)?.partner_cabinet || "https://app.wazzup24.com")
      : providerKey === "beget"
        ? "https://cp.beget.com"
        : providerKey === "regru"
          ? "https://www.reg.ru/user/"
          : null;

  return (
    <Shell userName={user?.name}>
      <nav className="kb-crumb" aria-label="Навигация">
        <Link href="/kb?tab=counterparties">Техкарты</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{data?.name || "…"}</span>
      </nav>

      {!data && !error ? (
        <p className="empty-hint" aria-live="polite">
          Загрузка…
        </p>
      ) : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}

      {data ? (
        <>
          <header className="kb-detail-head">
            <h1 className="page-title">{data.name}</h1>
            <p className="kb-detail-meta">
              {cpTypeLabel(data.type)}
              {data.contacts ? ` · ${data.contacts}` : ""}
              {cabinetUrl ? (
                <>
                  {" · "}
                  <a href={cabinetUrl} target="_blank" rel="noreferrer">
                    кабинет
                  </a>
                </>
              ) : null}
            </p>
          </header>

          {data.projects.length > 0 ? (
            <section className="kb-block">
              <h2 className="section-title">Проекты</h2>
              <ul className="kb-plain-list">
                {data.projects.map((p) => (
                  <li key={p.id}>
                    <Link href={`/kb/projects/${p.id}`}>{p.name}</Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section className="kb-block">
            <h2 className="section-title">Связи</h2>
            {data.links_by_role.length === 0 && ownedExtra.length === 0 ? (
              <p className="empty-hint">Пока пусто.</p>
            ) : null}
            {data.links_by_role.map((group) => (
              <div key={group.role} className="kb-group">
                <h3 className="kb-group__title">{roleLabel(group.role, true)}</h3>
                <ul className="kb-plain-list">
                  {group.items.map((item) => (
                    <li key={item.id}>
                      <Link href={`/kb/resources/${item.resource_id}`}>{item.resource_name}</Link>
                      {item.project_name ? (
                        <span className="kb-plain-list__meta">{item.project_name}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {ownedExtra.length > 0 ? (
              <div className="kb-group">
                <h3 className="kb-group__title">свои ресурсы</h3>
                <ul className="kb-plain-list">
                  {ownedExtra.map((r) => (
                    <li key={r.id}>
                      <Link href={`/kb/resources/${r.id}`}>{r.name}</Link>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>

          {providerKey ? (
            <section className="kb-block kb-live">
              <div className="kb-live__head">
                <h2 className="section-title" style={{ margin: 0 }}>
                  {LIVE_TITLES[providerKey]}
                </h2>
                <button
                  className="btn"
                  type="button"
                  disabled={refreshing}
                  aria-busy={refreshing}
                  aria-label={refreshing ? "Обновляю данные" : "Обновить данные"}
                  onClick={() => refreshLive()}
                >
                  {refreshing ? "Обновляю…" : "Обновить"}
                </button>
              </div>
              {data.live?.fetched_at ? (
                <p className="kb-detail-meta">
                  {new Date(data.live.fetched_at).toLocaleString("ru-RU")}
                </p>
              ) : null}
              {data.live?.error ? <p className="error">{data.live.error}</p> : null}

              {liveItems.length > 0 ? (
                <ul className="kb-plain-list">
                  {liveItems.map((item, idx) => {
                    const label = String(
                      item.domain || item.name || item.label || item.plainId || item.ip || `#${idx + 1}`
                    );
                    const meta = liveMetaParts(item).join(" · ");
                    return (
                      <li key={label + String(item.channelId || idx)}>
                        <span>{label}</span>
                        {meta ? <span className="kb-plain-list__meta">{meta}</span> : null}
                      </li>
                    );
                  })}
                </ul>
              ) : null}

              {data.unmatched.length > 0 ? (
                <div className="kb-group">
                  <h3 className="kb-group__title">нет в техкартах</h3>
                  <ul className="kb-plain-list">
                    {data.unmatched.map((item, idx) => (
                      <li key={String(item.label || item.channelId || idx)}>
                        {String(item.label || item.domain || item.name || "—")}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </section>
          ) : null}
        </>
      ) : null}
    </Shell>
  );
}
