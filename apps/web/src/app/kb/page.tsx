"use client";

import { FormEvent, Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Shell } from "@/components/Shell";
import { api, User, getToken } from "@/lib/api";
import { rememberRecent } from "@/lib/recent";

type Counterparty = { id: string; name: string; type: string; contacts: string; notes: string };
type Resource = {
  id: string;
  name: string;
  type: string;
  url: string;
  notes: string;
  is_ours: boolean;
  counterparty_id: string | null;
};
type Access = {
  id: string;
  label: string;
  login: string;
  url: string;
  instructions: string;
  has_secret: boolean;
  secret?: string | null;
};

function KnowledgeInner() {
  const params = useSearchParams();
  const initialQ = params.get("q") || "";
  const [user, setUser] = useState<User | null>(null);
  const [counterparties, setCounterparties] = useState<Counterparty[]>([]);
  const [resources, setResources] = useState<Resource[]>([]);
  const [selected, setSelected] = useState<Resource | null>(null);
  const [accesses, setAccesses] = useState<Access[]>([]);
  const [q, setQ] = useState(initialQ);
  const [error, setError] = useState("");
  const [cpName, setCpName] = useState("");
  const [resName, setResName] = useState("");
  const [resUrl, setResUrl] = useState("");
  const [resOurs, setResOurs] = useState(true);

  async function load(search = q) {
    const [u, cps, res] = await Promise.all([
      api<User>("/api/v1/auth/me"),
      api<Counterparty[]>(`/api/v1/knowledge/counterparties${search ? `?q=${encodeURIComponent(search)}` : ""}`),
      api<Resource[]>(`/api/v1/knowledge/resources${search ? `?q=${encodeURIComponent(search)}` : ""}`),
    ]);
    setUser(u);
    setCounterparties(cps);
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

  async function openResource(r: Resource) {
    setSelected(r);
    const rows = await api<Access[]>(`/api/v1/knowledge/resources/${r.id}/accesses`);
    setAccesses(rows);
  }

  async function reveal(id: string) {
    const data = await api<{ secret: string }>(`/api/v1/knowledge/accesses/${id}/secret`);
    setAccesses((prev) => prev.map((a) => (a.id === id ? { ...a, secret: data.secret } : a)));
  }

  async function addCounterparty(e: FormEvent) {
    e.preventDefault();
    await api("/api/v1/knowledge/counterparties", {
      method: "POST",
      body: JSON.stringify({ name: cpName, type: "partner" }),
    });
    setCpName("");
    await load();
  }

  async function addResource(e: FormEvent) {
    e.preventDefault();
    await api("/api/v1/knowledge/resources", {
      method: "POST",
      body: JSON.stringify({
        name: resName,
        url: resUrl,
        type: "site",
        is_ours: resOurs,
      }),
    });
    setResName("");
    setResUrl("");
    await load();
  }

  return (
    <Shell userName={user?.name}>
      <h1 className="page-title">База · Техкарты</h1>
      <p className="page-lead">Партнёрки, контрагенты и наши ресурсы — куда смотреть и чем заходить.</p>
      {error ? <p className="error">{error}</p> : null}

      <div className="kb-search">
        <input
          className="input"
          placeholder="Поиск по названию…"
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

      <div className="grid-2">
        <section>
          <h2 className="section-title">Контрагенты</h2>
          {counterparties.length === 0 ? <p className="empty-hint">Пока пусто — добавьте первого.</p> : null}
          {counterparties.map((c) => (
            <div key={c.id} className="card">
              <strong>{c.name}</strong> <span className="badge">{c.type}</span>
              {c.contacts ? <p className="muted">{c.contacts}</p> : null}
              {c.notes ? <p className="muted">{c.notes}</p> : null}
            </div>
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
              onClick={() => openResource(r).catch((e) => setError(e.message))}
            >
              <strong>{r.name}</strong>{" "}
              <span className={`badge${r.is_ours ? " badge--ours" : ""}`}>{r.is_ours ? "наши" : r.type}</span>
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
        <section style={{ marginTop: "1.75rem" }}>
          <h2 className="section-title">Доступы · {selected.name}</h2>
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
                  <button className="btn" type="button" onClick={() => reveal(a.id).catch((e) => setError(e.message))}>
                    Показать секрет
                  </button>
                </div>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}
    </Shell>
  );
}

export default function KnowledgePage() {
  return (
    <Suspense fallback={<Shell><p className="empty-hint">Загрузка базы…</p></Shell>}>
      <KnowledgeInner />
    </Suspense>
  );
}
