"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Shell } from "@/components/Shell";
import { api, User, getToken } from "@/lib/api";
import { Access, Resource, resourceTypeLabel, roleLabel } from "@/lib/kb";

type LinkRow = {
  id: string;
  role: string;
  counterparty_id: string | null;
  counterparty_name?: string | null;
  target_resource_name?: string | null;
};

export default function ResourceDetailPage() {
  const params = useParams();
  const id = String(params.id || "");
  const [user, setUser] = useState<User | null>(null);
  const [resource, setResource] = useState<Resource | null>(null);
  const [accesses, setAccesses] = useState<Access[]>([]);
  const [links, setLinks] = useState<LinkRow[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [u, found, a, l] = await Promise.all([
        api<User>("/api/v1/auth/me"),
        api<Resource>(`/api/v1/knowledge/resources/${id}`),
        api<Access[]>(`/api/v1/knowledge/resources/${id}/accesses`),
        api<LinkRow[]>(`/api/v1/knowledge/resources/${id}/links`),
      ]);
      setUser(u);
      setResource(found);
      setAccesses(a);
      setLinks(l);
    } catch (e) {
      setResource(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    if (!getToken()) {
      window.location.href = `/login?next=/kb/resources/${id}`;
      return;
    }
    load();
  }, [id, load]);

  useEffect(() => {
    const base = "Техкарты · WorldCashbox Офис";
    document.title = resource?.name ? `${resource.name} · ${base}` : base;
  }, [resource?.name]);

  async function reveal(accessId: string) {
    const data = await api<{ secret: string }>(`/api/v1/knowledge/accesses/${accessId}/secret`);
    setAccesses((prev) => prev.map((a) => (a.id === accessId ? { ...a, secret: data.secret } : a)));
  }

  return (
    <Shell userName={user?.name}>
      <nav className="kb-crumb" aria-label="Навигация">
        <Link href="/kb?tab=resources">Техкарты</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{resource?.name || "…"}</span>
      </nav>

      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {loading && !resource ? (
        <p className="empty-hint" aria-live="polite">
          Загрузка…
        </p>
      ) : null}

      {resource ? (
        <>
          <header className="kb-detail-head">
            <h1 className="page-title">{resource.name}</h1>
            <p className="kb-detail-meta">
              {resourceTypeLabel(resource.type)}
              {resource.project_id && resource.project_name ? (
                <>
                  {" · "}
                  <Link href={`/kb/projects/${resource.project_id}`}>{resource.project_name}</Link>
                </>
              ) : null}
            </p>
            {resource.url ? (
              <p className="kb-detail-meta">
                <a href={resource.url} target="_blank" rel="noreferrer">
                  {resource.url}
                </a>
              </p>
            ) : null}
          </header>

          {links.length > 0 ? (
            <section className="kb-block">
              <h2 className="section-title">Связи</h2>
              <ul className="kb-plain-list">
                {links.map((l) => (
                  <li key={l.id}>
                    <span className="kb-plain-list__role">{roleLabel(l.role)}</span>
                    {l.counterparty_id ? (
                      <Link href={`/kb/counterparties/${l.counterparty_id}`}>
                        {l.counterparty_name || "контрагент"}
                      </Link>
                    ) : (
                      <span>{l.target_resource_name}</span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section className="kb-block">
            <h2 className="section-title">Доступы</h2>
            {accesses.length === 0 ? <p className="empty-hint">Нет записей.</p> : null}
            <ul className="kb-access-list">
              {accesses.map((a) => (
                <li key={a.id} className="kb-access">
                  <div className="kb-access__top">
                    <strong>{a.label}</strong>
                    {a.url ? (
                      <a href={a.url} target="_blank" rel="noreferrer">
                        открыть
                      </a>
                    ) : null}
                  </div>
                  {a.login ? <p className="kb-access__line">Логин: {a.login}</p> : null}
                  {a.instructions ? <p className="muted">{a.instructions}</p> : null}
                  {a.has_secret ? (
                    <div className="row">
                      {a.secret != null ? (
                        <code className="secret-code">{a.secret}</code>
                      ) : (
                        <span className="muted">Секрет скрыт</span>
                      )}
                      <button
                        className="btn"
                        type="button"
                        onClick={() => reveal(a.id).catch((e) => setError(e.message))}
                      >
                        Показать
                      </button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : null}
    </Shell>
  );
}
