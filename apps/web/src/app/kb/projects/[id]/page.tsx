"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Shell } from "@/components/Shell";
import { api, User, getToken } from "@/lib/api";
import { KIND_LABELS, ProjectDetail, roleLabel } from "@/lib/kb";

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
      <p className="muted">
        <Link href="/kb">← База</Link>
      </p>
      {!data && !error ? <p className="empty-hint">Загрузка…</p> : null}
      {error ? <p className="error">{error}</p> : null}
      {data ? (
        <>
          <h1 className="page-title">{data.name}</h1>
          <p className="page-lead">
            <span className="badge">{KIND_LABELS[data.kind] || data.kind}</span>
            {data.notes ? ` · ${data.notes}` : ""}
          </p>

          <section style={{ marginTop: "1.5rem" }}>
            <h2 className="section-title">Ресурсы</h2>
            {data.resources.length === 0 ? <p className="empty-hint">Нет ресурсов в проекте.</p> : null}
            {data.resources.map((r) => (
              <div key={r.id} className="card">
                <strong>{r.name}</strong>{" "}
                <span className={`badge${r.is_ours ? " badge--ours" : ""}`}>{r.type}</span>
                {r.url ? (
                  <p className="muted">
                    <a href={r.url} target="_blank" rel="noreferrer">
                      {r.url}
                    </a>
                  </p>
                ) : null}
                {r.notes ? <p className="muted">{r.notes}</p> : null}
              </div>
            ))}
          </section>

          <section style={{ marginTop: "1.5rem" }}>
            <h2 className="section-title">Контрагенты</h2>
            {data.counterparties.length === 0 ? (
              <p className="empty-hint">Пока не связаны через ресурсы.</p>
            ) : null}
            <div className="kb-chip-row">
              {data.counterparties.map((c) => (
                <Link key={c.id} href={`/kb/counterparties/${c.id}`} className="badge badge--link">
                  {c.name}
                </Link>
              ))}
            </div>
          </section>

          {data.links.length > 0 ? (
            <section style={{ marginTop: "1.5rem" }}>
              <h2 className="section-title">Связи</h2>
              {data.links.map((l) => (
                <div key={l.id} className="card">
                  <strong>{l.resource_name}</strong>{" "}
                  <span className="badge">{roleLabel(l.role)}</span>{" "}
                  {l.counterparty_id ? (
                    <Link href={`/kb/counterparties/${l.counterparty_id}`}>
                      {l.counterparty_name || "контрагент"}
                    </Link>
                  ) : (
                    l.target_resource_name
                  )}
                </div>
              ))}
            </section>
          ) : null}
        </>
      ) : null}
    </Shell>
  );
}
