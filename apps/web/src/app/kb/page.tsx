"use client";

import { FormEvent, Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Shell } from "@/components/Shell";
import { api, User, getToken } from "@/lib/api";
import { rememberRecent } from "@/lib/recent";
import { Counterparty, KIND_LABELS, Project, Resource } from "@/lib/kb";

function KnowledgeInner() {
  const params = useSearchParams();
  const initialQ = params.get("q") || "";
  const [user, setUser] = useState<User | null>(null);
  const [counterparties, setCounterparties] = useState<Counterparty[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [resources, setResources] = useState<Resource[]>([]);
  const [selected, setSelected] = useState<Resource | null>(null);
  const [q, setQ] = useState(initialQ);
  const [error, setError] = useState("");
  const [cpName, setCpName] = useState("");
  const [projName, setProjName] = useState("");
  const [projKind, setProjKind] = useState("site");
  const [resName, setResName] = useState("");
  const [resUrl, setResUrl] = useState("");
  const [resOurs, setResOurs] = useState(true);
  const [resProjectId, setResProjectId] = useState("");
  const [resType, setResType] = useState("site");

  async function load(search = q) {
    const qs = search ? `?q=${encodeURIComponent(search)}` : "";
    const [u, cps, projs, res] = await Promise.all([
      api<User>("/api/v1/auth/me"),
      api<Counterparty[]>(`/api/v1/knowledge/counterparties${qs}`),
      api<Project[]>(`/api/v1/knowledge/projects${qs}`),
      api<Resource[]>(`/api/v1/knowledge/resources${qs}`),
    ]);
    setUser(u);
    setCounterparties(cps);
    setProjects(projs);
    setResources(res);
  }

  useEffect(() => {
    if (!getToken()) {
      window.location.href = "/login?next=/kb";
      return;
    }
    rememberRecent({ id: "knowledge", label: "База", href: "/kb", external: false });
    const fromUrl = params.get("q") || "";
    setQ(fromUrl);
    load(fromUrl).catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  async function addCounterparty(e: FormEvent) {
    e.preventDefault();
    await api("/api/v1/knowledge/counterparties", {
      method: "POST",
      body: JSON.stringify({ name: cpName, type: "partner" }),
    });
    setCpName("");
    await load();
  }

  async function addProject(e: FormEvent) {
    e.preventDefault();
    await api("/api/v1/knowledge/projects", {
      method: "POST",
      body: JSON.stringify({ name: projName, kind: projKind }),
    });
    setProjName("");
    await load();
  }

  async function addResource(e: FormEvent) {
    e.preventDefault();
    await api("/api/v1/knowledge/resources", {
      method: "POST",
      body: JSON.stringify({
        name: resName,
        url: resUrl,
        type: resType,
        is_ours: resOurs,
        project_id: resProjectId || null,
      }),
    });
    setResName("");
    setResUrl("");
    await load();
  }

  return (
    <Shell userName={user?.name}>
      <h1 className="page-title">База · Техкарты</h1>
      <p className="page-lead">
        Проекты, контрагенты и ресурсы — как связано и чем заходить.
      </p>
      {error ? <p className="error">{error}</p> : null}

      <div className="kb-search">
        <input
          className="input"
          placeholder="Поиск: Beget, worldcashbox, Kanban…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") load().catch((err) => setError(err.message));
          }}
        />
        <button className="btn" type="button" onClick={() => load().catch((e) => setError(e.message))}>
          Найти
        </button>
      </div>

      <div className="grid-3">
        <section>
          <h2 className="section-title">Проекты</h2>
          {projects.length === 0 ? <p className="empty-hint">Пока пусто.</p> : null}
          {projects.map((p) => (
            <Link key={p.id} href={`/kb/projects/${p.id}`} className="card card-btn">
              <strong>{p.name}</strong>{" "}
              <span className="badge">{KIND_LABELS[p.kind] || p.kind}</span>
              {p.notes ? <p className="muted">{p.notes}</p> : null}
            </Link>
          ))}
          <form onSubmit={addProject} className="card">
            <label className="field">
              Новый проект
              <input value={projName} onChange={(e) => setProjName(e.target.value)} required />
            </label>
            <label className="field">
              Тип
              <select value={projKind} onChange={(e) => setProjKind(e.target.value)}>
                <option value="site">сайт</option>
                <option value="bitrix">битрикс</option>
                <option value="app">приложение</option>
                <option value="partner">партнёрка</option>
                <option value="other">прочее</option>
              </select>
            </label>
            <button className="btn btn-primary" type="submit">
              Добавить
            </button>
          </form>
        </section>

        <section>
          <h2 className="section-title">Контрагенты</h2>
          {counterparties.length === 0 ? <p className="empty-hint">Пока пусто.</p> : null}
          {counterparties.map((c) => (
            <Link key={c.id} href={`/kb/counterparties/${c.id}`} className="card card-btn">
              <strong>{c.name}</strong> <span className="badge">{c.type}</span>
              {c.contacts ? <p className="muted">{c.contacts}</p> : null}
              {c.notes ? <p className="muted">{c.notes}</p> : null}
            </Link>
          ))}
          <form onSubmit={addCounterparty} className="card">
            <label className="field">
              Новый контрагент
              <input value={cpName} onChange={(e) => setCpName(e.target.value)} required />
            </label>
            <button className="btn btn-primary" type="submit">
              Добавить
            </button>
          </form>
        </section>

        <section>
          <h2 className="section-title">Ресурсы</h2>
          {resources.length === 0 ? <p className="empty-hint">Добавьте сайт, бот или хостинг.</p> : null}
          {resources.map((r) => (
            <button
              key={r.id}
              type="button"
              className={`card card-btn${selected?.id === r.id ? " is-selected" : ""}`}
              onClick={() => setSelected(r)}
            >
              <strong>{r.name}</strong>{" "}
              <span className={`badge${r.is_ours ? " badge--ours" : ""}`}>
                {r.is_ours ? "наши" : r.type}
              </span>
              {r.project_name ? <p className="muted">Проект: {r.project_name}</p> : null}
              {r.url ? (
                <p className="muted">
                  <a href={r.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                    {r.url}
                  </a>
                </p>
              ) : null}
            </button>
          ))}
          <form onSubmit={addResource} className="card">
            <label className="field">
              Новый ресурс
              <input value={resName} onChange={(e) => setResName(e.target.value)} required />
            </label>
            <label className="field">
              URL
              <input value={resUrl} onChange={(e) => setResUrl(e.target.value)} />
            </label>
            <label className="field">
              Тип
              <select value={resType} onChange={(e) => setResType(e.target.value)}>
                <option value="site">сайт</option>
                <option value="domain">домен</option>
                <option value="vps">VPS</option>
                <option value="panel">панель</option>
                <option value="bot">бот</option>
                <option value="bitrix">битрикс</option>
                <option value="other">прочее</option>
              </select>
            </label>
            <label className="field">
              Проект
              <select value={resProjectId} onChange={(e) => setResProjectId(e.target.value)}>
                <option value="">— без проекта —</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="row" style={{ marginBottom: "0.85rem" }}>
              <input type="checkbox" checked={resOurs} onChange={(e) => setResOurs(e.target.checked)} />
              Наш ресурс
            </label>
            <button className="btn btn-primary" type="submit">
              Добавить
            </button>
          </form>
        </section>
      </div>

      {selected ? (
        <ResourceAccessPanel
          resource={selected}
          onError={(msg) => setError(msg)}
          onClose={() => setSelected(null)}
        />
      ) : null}
    </Shell>
  );
}

function ResourceAccessPanel({
  resource,
  onError,
  onClose,
}: {
  resource: Resource;
  onError: (msg: string) => void;
  onClose: () => void;
}) {
  const [accesses, setAccesses] = useState<
    Array<{
      id: string;
      label: string;
      login: string;
      url: string;
      instructions: string;
      has_secret: boolean;
      secret?: string | null;
    }>
  >([]);
  const [links, setLinks] = useState<
    Array<{ id: string; role: string; counterparty_name?: string | null; counterparty_id?: string | null }>
  >([]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      api<typeof accesses>(`/api/v1/knowledge/resources/${resource.id}/accesses`),
      api<typeof links>(`/api/v1/knowledge/resources/${resource.id}/links`),
    ])
      .then(([a, l]) => {
        if (cancelled) return;
        setAccesses(a);
        setLinks(l);
      })
      .catch((e) => {
        if (!cancelled) onError(e.message);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resource.id]);

  async function reveal(id: string) {
    const data = await api<{ secret: string }>(`/api/v1/knowledge/accesses/${id}/secret`);
    setAccesses((prev) => prev.map((a) => (a.id === id ? { ...a, secret: data.secret } : a)));
  }

  return (
    <section style={{ marginTop: "1.75rem" }}>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: "0.75rem" }}>
        <h2 className="section-title" style={{ margin: 0 }}>
          {resource.name}
        </h2>
        <button className="btn btn-ghost" type="button" onClick={onClose}>
          Закрыть
        </button>
      </div>
      {resource.project_id && resource.project_name ? (
        <p className="muted">
          Проект:{" "}
          <Link href={`/kb/projects/${resource.project_id}`}>{resource.project_name}</Link>
        </p>
      ) : null}
      {links.length > 0 ? (
        <div className="kb-links" style={{ marginBottom: "1rem" }}>
          {links.map((l) => (
            <span key={l.id} className="badge">
              {l.role}
              {l.counterparty_id ? (
                <>
                  :{" "}
                  <Link href={`/kb/counterparties/${l.counterparty_id}`}>
                    {l.counterparty_name || "контрагент"}
                  </Link>
                </>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}
      <h3 className="section-title">Доступы</h3>
      {accesses.length === 0 ? <p className="empty-hint">Пока нет записей доступа</p> : null}
      {accesses.map((a) => (
        <div key={a.id} className="card">
          <strong>{a.label}</strong>
          {a.login ? <p>Логин: {a.login}</p> : null}
          {a.url ? (
            <p>
              <a href={a.url} target="_blank" rel="noreferrer">
                {a.url}
              </a>
            </p>
          ) : null}
          {a.instructions ? <p className="muted">{a.instructions}</p> : null}
          {a.has_secret ? (
            <div className="row">
              {a.secret != null ? <code className="secret-code">{a.secret}</code> : <span className="muted">Секрет скрыт</span>}
              <button className="btn" type="button" onClick={() => reveal(a.id).catch((e) => onError(e.message))}>
                Показать секрет
              </button>
            </div>
          ) : null}
        </div>
      ))}
    </section>
  );
}

export default function KnowledgePage() {
  return (
    <Suspense fallback={<Shell><p className="empty-hint">Загрузка базы…</p></Shell>}>
      <KnowledgeInner />
    </Suspense>
  );
}
