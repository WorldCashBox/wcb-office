"use client";

import { FormEvent, Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Shell } from "@/components/Shell";
import { api, User, getToken } from "@/lib/api";
import { rememberRecent } from "@/lib/recent";
import {
  CP_TYPE_LABELS,
  Counterparty,
  KIND_LABELS,
  Project,
  RESOURCE_TYPE_LABELS,
  Resource,
} from "@/lib/kb";

type Seg = "all" | "projects" | "counterparties" | "resources";

type Row = {
  key: string;
  href: string;
  title: string;
  kind: string;
  meta: string;
};

function KnowledgeInner() {
  const params = useSearchParams();
  const router = useRouter();
  const initialQ = params.get("q") || "";
  const initialSeg = (params.get("tab") as Seg) || "all";
  const [user, setUser] = useState<User | null>(null);
  const [counterparties, setCounterparties] = useState<Counterparty[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [resources, setResources] = useState<Resource[]>([]);
  const [q, setQ] = useState(initialQ);
  const [seg, setSeg] = useState<Seg>(
    ["all", "projects", "counterparties", "resources"].includes(initialSeg) ? initialSeg : "all"
  );
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [addKind, setAddKind] = useState<"project" | "counterparty" | "resource">("resource");
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [typeVal, setTypeVal] = useState("site");
  const [projectId, setProjectId] = useState("");
  const [loading, setLoading] = useState(true);

  async function load(search = q) {
    setLoading(true);
    const qs = search ? `?q=${encodeURIComponent(search)}` : "";
    try {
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
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!getToken()) {
      window.location.href = "/login?next=/kb";
      return;
    }
    rememberRecent({ id: "knowledge", label: "База", href: "/kb", external: false });
    const fromUrl = params.get("q") || "";
    const tab = (params.get("tab") as Seg) || "all";
    setQ(fromUrl);
    if (["all", "projects", "counterparties", "resources"].includes(tab)) setSeg(tab);
    load(fromUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  function syncUrl(nextQ: string, nextSeg: Seg) {
    const sp = new URLSearchParams();
    if (nextQ.trim()) sp.set("q", nextQ.trim());
    if (nextSeg !== "all") sp.set("tab", nextSeg);
    const s = sp.toString();
    router.replace(s ? `/kb?${s}` : "/kb");
  }

  function onSearch(e: FormEvent) {
    e.preventDefault();
    syncUrl(q, seg);
    load(q).catch((err) => setError(err.message));
  }

  function changeSeg(next: Seg) {
    setSeg(next);
    syncUrl(q, next);
  }

  async function onAdd(e: FormEvent) {
    e.preventDefault();
    if (addKind === "project") {
      await api("/api/v1/knowledge/projects", {
        method: "POST",
        body: JSON.stringify({ name, kind: typeVal }),
      });
    } else if (addKind === "counterparty") {
      await api("/api/v1/knowledge/counterparties", {
        method: "POST",
        body: JSON.stringify({ name, type: typeVal || "partner" }),
      });
    } else {
      await api("/api/v1/knowledge/resources", {
        method: "POST",
        body: JSON.stringify({
          name,
          url,
          type: typeVal,
          is_ours: true,
          project_id: projectId || null,
        }),
      });
    }
    setName("");
    setUrl("");
    setProjectId("");
    setAdding(false);
    await load();
  }

  const rows: Row[] = useMemo(() => {
    const out: Row[] = [];
    if (seg === "all" || seg === "projects") {
      for (const p of projects) {
        out.push({
          key: `p-${p.id}`,
          href: `/kb/projects/${p.id}`,
          title: p.name,
          kind: KIND_LABELS[p.kind] || p.kind,
          meta: "проект",
        });
      }
    }
    if (seg === "all" || seg === "counterparties") {
      for (const c of counterparties) {
        out.push({
          key: `c-${c.id}`,
          href: `/kb/counterparties/${c.id}`,
          title: c.name,
          kind: CP_TYPE_LABELS[c.type] || c.type,
          meta: "контрагент",
        });
      }
    }
    if (seg === "all" || seg === "resources") {
      for (const r of resources) {
        out.push({
          key: `r-${r.id}`,
          href: `/kb/resources/${r.id}`,
          title: r.name,
          kind: RESOURCE_TYPE_LABELS[r.type] || r.type,
          meta: r.project_name || "ресурс",
        });
      }
    }
    out.sort((a, b) => a.title.localeCompare(b.title, "ru"));
    return out;
  }, [seg, projects, counterparties, resources]);

  const counts = {
    all: projects.length + counterparties.length + resources.length,
    projects: projects.length,
    counterparties: counterparties.length,
    resources: resources.length,
  };

  return (
    <Shell userName={user?.name}>
      <div className="kb-index">
        <header className="kb-index__head">
          <h1 className="page-title">Техкарты</h1>
          <button
            className="btn"
            type="button"
            onClick={() => setAdding((v) => !v)}
            aria-expanded={adding}
          >
            {adding ? "Отмена" : "Добавить"}
          </button>
        </header>

        {error ? <p className="error">{error}</p> : null}

        <form className="kb-toolbar" onSubmit={onSearch} role="search">
          <label className="visually-hidden" htmlFor="kb-q">
            Поиск
          </label>
          <input
            id="kb-q"
            className="input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Beget, worldcashbox, Wazzup…"
            autoComplete="off"
          />
          <button className="btn btn-primary" type="submit">
            Найти
          </button>
        </form>

        <div className="kb-segs" role="tablist" aria-label="Разделы">
          {(
            [
              ["all", "Все"],
              ["projects", "Проекты"],
              ["counterparties", "Контрагенты"],
              ["resources", "Ресурсы"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={seg === id}
              className={`kb-seg${seg === id ? " is-active" : ""}`}
              onClick={() => changeSeg(id)}
            >
              {label}
              <span className="kb-seg__n">{counts[id]}</span>
            </button>
          ))}
        </div>

        {adding ? (
          <form className="kb-add" onSubmit={onAdd}>
            <div className="kb-add__row">
              <label className="field">
                Что
                <select
                  value={addKind}
                  onChange={(e) => {
                    const v = e.target.value as typeof addKind;
                    setAddKind(v);
                    setTypeVal(v === "counterparty" ? "partner" : "site");
                  }}
                >
                  <option value="resource">Ресурс</option>
                  <option value="project">Проект</option>
                  <option value="counterparty">Контрагент</option>
                </select>
              </label>
              <label className="field">
                Название
                <input value={name} onChange={(e) => setName(e.target.value)} required />
              </label>
            </div>
            {addKind === "resource" ? (
              <div className="kb-add__row">
                <label className="field">
                  URL
                  <input value={url} onChange={(e) => setUrl(e.target.value)} />
                </label>
                <label className="field">
                  Тип
                  <select value={typeVal} onChange={(e) => setTypeVal(e.target.value)}>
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
                  <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                    <option value="">—</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            ) : null}
            {addKind === "project" ? (
              <label className="field">
                Тип
                <select value={typeVal} onChange={(e) => setTypeVal(e.target.value)}>
                  <option value="site">сайт</option>
                  <option value="bitrix">битрикс</option>
                  <option value="app">приложение</option>
                  <option value="partner">партнёрка</option>
                  <option value="other">прочее</option>
                </select>
              </label>
            ) : null}
            {addKind === "counterparty" ? (
              <label className="field">
                Тип
                <select value={typeVal} onChange={(e) => setTypeVal(e.target.value)}>
                  <option value="partner">партнёр</option>
                  <option value="contractor">подрядчик</option>
                  <option value="other">прочее</option>
                </select>
              </label>
            ) : null}
            <button className="btn btn-primary" type="submit">
              Сохранить
            </button>
          </form>
        ) : null}

        {loading && rows.length === 0 ? <p className="empty-hint">Загрузка…</p> : null}
        {!loading && rows.length === 0 ? <p className="empty-hint">Ничего не найдено.</p> : null}

        {rows.length > 0 ? (
          <ul className="kb-list">
            {rows.map((row) => (
              <li key={row.key}>
                <Link href={row.href} className="kb-row">
                  <span className="kb-row__title">{row.title}</span>
                  <span className="kb-row__kind">{row.kind}</span>
                  <span className="kb-row__meta">{row.meta}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Shell>
  );
}

export default function KnowledgePage() {
  return (
    <Suspense
      fallback={
        <Shell>
          <p className="empty-hint">Загрузка…</p>
        </Shell>
      }
    >
      <KnowledgeInner />
    </Suspense>
  );
}
