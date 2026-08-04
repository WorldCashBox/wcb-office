"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Shell } from "@/components/Shell";
import { api, User, getToken } from "@/lib/api";
import { KIND_LABELS, ProjectDetail, RESOURCE_TYPE_LABELS, roleLabel } from "@/lib/kb";

export default function ProjectDetailPage() {
  const params = useParams();
  const id = String(params.id || "");
  const [user, setUser] = useState<User | null>(null);
  const [data, setData] = useState<ProjectDetail | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const [u, detail] = await Promise.all([
      api<User>("/api/v1/auth/me"),
      api<ProjectDetail>(`/api/v1/knowledge/projects/${id}`),
    ]);
    setUser(u);
    setData(detail);
  }, [id]);

  useEffect(() => {
    if (!getToken()) {
      window.location.href = `/login?next=/kb/projects/${id}`;
      return;
    }
    load().catch((e) => setError(e.message));
  }, [id, load]);

  return (
    <Shell userName={user?.name}>
      <nav className="kb-crumb">
        <Link href="/kb?tab=projects">Техкарты</Link>
        <span aria-hidden="true">/</span>
        <span>{data?.name || "…"}</span>
      </nav>

      {!data && !error ? <p className="empty-hint">Загрузка…</p> : null}
      {error ? <p className="error">{error}</p> : null}

      {data ? (
        <>
          <header className="kb-detail-head">
            <h1 className="page-title">{data.name}</h1>
            <p className="kb-detail-meta">{KIND_LABELS[data.kind] || data.kind}</p>
          </header>

          <section className="kb-block">
            <h2 className="section-title">Ресурсы</h2>
            {data.resources.length === 0 ? <p className="empty-hint">Пусто.</p> : null}
            <ul className="kb-plain-list">
              {data.resources.map((r) => (
                <li key={r.id}>
                  <Link href={`/kb/resources/${r.id}`}>{r.name}</Link>
                  <span className="kb-plain-list__meta">
                    {RESOURCE_TYPE_LABELS[r.type] || r.type}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          {data.counterparties.length > 0 ? (
            <section className="kb-block">
              <h2 className="section-title">Контрагенты</h2>
              <ul className="kb-plain-list">
                {data.counterparties.map((c) => (
                  <li key={c.id}>
                    <Link href={`/kb/counterparties/${c.id}`}>{c.name}</Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {data.links.length > 0 ? (
            <section className="kb-block">
              <h2 className="section-title">Связи</h2>
              <ul className="kb-plain-list">
                {data.links.map((l) => (
                  <li key={l.id}>
                    <Link href={`/kb/resources/${l.resource_id}`}>{l.resource_name}</Link>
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
        </>
      ) : null}
    </Shell>
  );
}
