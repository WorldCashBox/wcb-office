"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Shell } from "@/components/Shell";
import { api, User, getToken } from "@/lib/api";
import { CounterpartyDetail, KIND_LABELS, roleLabel } from "@/lib/kb";

const LIVE_PROVIDERS: Record<string, "beget" | "regru" | "wazzup"> = {
  beget: "beget",
  "reg.ru": "regru",
  wazzup: "wazzup",
};

const LIVE_TITLES: Record<string, string> = {
  beget: "Beget API",
  regru: "Reg.ru API (wcb)",
  wazzup: "Wazzup API · каналы",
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

  return (
    <Shell userName={user?.name}>
      <p className="muted">
        <Link href="/kb">← База</Link>
      </p>
      {!data && !error ? <p className="empty-hint">Загрузка…</p> : null}
      {error ? <p className="error">{error}</p> : null}
      {data ? (
        <>
          <h1 className="page-title">{data.name}</h1>
          <p className="page-lead">
            <span className="badge">{data.type}</span>
            {data.contacts ? ` · ${data.contacts}` : ""}
          </p>
          {data.notes ? <p className="muted">{data.notes}</p> : null}

          {data.projects.length > 0 ? (
            <section style={{ marginTop: "1.5rem" }}>
              <h2 className="section-title">Связанные проекты</h2>
              <div className="kb-chip-row">
                {data.projects.map((p) => (
                  <Link key={p.id} href={`/kb/projects/${p.id}`} className="badge badge--link">
                    {p.name} · {KIND_LABELS[p.kind] || p.kind}
                  </Link>
                ))}
              </div>
            </section>
          ) : null}

          <section style={{ marginTop: "1.5rem" }}>
            <h2 className="section-title">Как связано</h2>
            {data.links_by_role.length === 0 && data.owned_resources.length === 0 ? (
              <p className="empty-hint">Пока нет связей с ресурсами.</p>
            ) : null}
            {data.links_by_role.map((group) => (
              <div key={group.role} className="kb-role-block">
                <h3 className="kb-role-title">{roleLabel(group.role, true)}</h3>
                {group.items.map((item) => (
                  <div key={item.id} className="card">
                    <strong>{item.resource_name}</strong>{" "}
                    <span className="badge">{item.resource_type}</span>
                    {item.project_id && item.project_name ? (
                      <p className="muted">
                        Проект:{" "}
                        <Link href={`/kb/projects/${item.project_id}`}>{item.project_name}</Link>
                      </p>
                    ) : null}
                    {item.resource_url ? (
                      <p className="muted">
                        <a href={item.resource_url} target="_blank" rel="noreferrer">
                          {item.resource_url}
                        </a>
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            ))}
            {data.owned_resources.length > 0 ? (
              <div className="kb-role-block">
                <h3 className="kb-role-title">Кабинеты / владелец</h3>
                {data.owned_resources.map((r) => (
                  <div key={r.id} className="card">
                    <strong>{r.name}</strong> <span className="badge">{r.type}</span>
                    {r.url ? (
                      <p className="muted">
                        <a href={r.url} target="_blank" rel="noreferrer">
                          {r.url}
                        </a>
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
          </section>

          {providerKey ? (
            <section style={{ marginTop: "1.75rem" }} className="kb-live">
              <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                <h2 className="section-title" style={{ margin: 0 }}>
                  Live · {LIVE_TITLES[providerKey] || providerKey}
                </h2>
                <button className="btn" type="button" disabled={refreshing} onClick={() => refreshLive()}>
                  {refreshing ? "Обновляю…" : "Обновить"}
                </button>
              </div>
              {data.live?.fetched_at ? (
                <p className="muted">Снимок: {new Date(data.live.fetched_at).toLocaleString("ru-RU")}</p>
              ) : (
                <p className="muted">Снимка ещё нет — нажмите «Обновить».</p>
              )}
              {data.live?.error ? <p className="error">API: {data.live.error}</p> : null}

              {providerKey === "wazzup" && data.live?.payload ? (
                <p className="muted" style={{ marginTop: "0.5rem" }}>
                  {(data.live.payload as { partner_note?: string }).partner_note ||
                    "Биллинг и рефералки — в кабинете партнёра (не в API)."}{" "}
                  <a
                    href={String((data.live.payload as { partner_cabinet?: string }).partner_cabinet || "https://app.wazzup24.com")}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Открыть кабинет
                  </a>
                </p>
              ) : null}

              {liveItems.length > 0 ? (
                <div className="kb-live-list">
                  {liveItems.map((item, idx) => {
                    const label = String(
                      item.domain || item.name || item.label || item.plainId || item.ip || `#${idx + 1}`
                    );
                    const meta = [
                      item.transport ? String(item.transport) : "",
                      item.plainId && item.plainId !== label ? String(item.plainId) : "",
                      item.channelId ? `id ${item.channelId}` : "",
                      item.ip ? `IP ${item.ip}` : "",
                      item.expiration_date ? `до ${item.expiration_date}` : "",
                      item.state ? String(item.state) : "",
                      item.status ? String(item.status) : "",
                    ]
                      .filter(Boolean)
                      .join(" · ");
                    return (
                      <div key={label + String(item.channelId || idx)} className="card">
                        <strong>{label}</strong>
                        {meta ? <p className="muted">{meta}</p> : null}
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {data.unmatched.length > 0 ? (
                <div style={{ marginTop: "1rem" }}>
                  <h3 className="kb-role-title">Есть в API, нет в техкартах</h3>
                  {data.unmatched.map((item, idx) => (
                    <div key={String(item.label || item.channelId || idx)} className="card">
                      <strong>{String(item.label || item.domain || item.name || "—")}</strong>
                      <p className="muted">Не привязано к ресурсу — добавьте вручную и поставьте связь.</p>
                    </div>
                  ))}
                </div>
              ) : null}
            </section>
          ) : null}
        </>
      ) : null}
    </Shell>
  );
}
