"use client";

import { FormEvent, Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Shell } from "@/components/Shell";
import { api, User } from "@/lib/api";
import { rememberRecent } from "@/lib/recent";
import {
  cpTypeLabel,
  Counterparty,
  kindLabel,
  Project,
  resourceTypeLabel,
  Resource,
} from "@/lib/kb";

type Seg = "all" | "projects" | "counterparties" | "resources";
type Entity = "project" | "counterparty" | "resource";

type Row = {
  key: string;
  href: string;
  title: string;
  entity: Entity;
  chip: string;
  sub: string;
  label: string;
  actionHref?: string;
  actionLabel?: string;
};

const ENTITY_CHIP: Record<Entity, string> = {
  project: "проект",
  counterparty: "контрагент",
  resource: "ресурс",
};

const CP_CABINET: Record<string, { href: string; label: string }> = {
  beget: { href: "https://cp.beget.com", label: "Кабинет" },
  "reg.ru": { href: "https://www.reg.ru/user/", label: "Кабинет" },
  wazzup: { href: "https://app.wazzup24.com", label: "Кабинет" },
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
    rememberRecent({ id: "knowledge", label: "База", href: "/kb", external: false });
    const fromUrl = params.get("q") || "";
    const tab = (params.get("tab") as Seg) || "all";
    setQ(fromUrl);
    if (["all", "projects", "counterparties", "resources"].includes(tab)) setSeg(tab);
    load(fromUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  useEffect(() => {
    document.title = "Техкарты · WorldCashbox Офис";
  }, []);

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
    const all = seg === "all";
    if (all || seg === "projects") {
      for (const p of projects) {
        const type = kindLabel(p.kind);
        out.push({
          key: `p-${p.id}`,
          href: `/kb/projects/${p.id}`,
          title: p.name,
          entity: "project",
          chip: all ? ENTITY_CHIP.project : type,
          sub: all ? type : "",
          label: `проект, ${type}: ${p.name}`,
        });
      }
    }
    if (all || seg === "counterparties") {
      for (const c of counterparties) {
        const type = cpTypeLabel(c.type);
        const cabinet = CP_CABINET[c.name.trim().toLowerCase()];
        out.push({
          key: `c-${c.id}`,
          href: `/kb/counterparties/${c.id}`,
          title: c.name,
          entity: "counterparty",
          chip: all ? ENTITY_CHIP.counterparty : type,
          sub: all ? type : "",
          label: `контрагент, ${type}: ${c.name}`,
          actionHref: cabinet?.href,
          actionLabel: cabinet?.label,
        });
      }
    }
    if (all || seg === "resources") {
      for (const r of resources) {
        const type = resourceTypeLabel(r.type);
        const project = r.project_name || "";
        const open = r.url?.trim() || "";
        out.push({
          key: `r-${r.id}`,
          href: `/kb/resources/${r.id}`,
          title: r.name,
          entity: "resource",
          chip: all ? ENTITY_CHIP.resource : type,
          sub: all ? (project ? `${type} · ${project}` : type) : project,
          label: project ? `ресурс, ${type}, ${project}: ${r.name}` : `ресурс, ${type}: ${r.name}`,
          actionHref: open || undefined,
          actionLabel: open ? "Сайт" : undefined,
        });
      }
    }
    out.sort((a, b) => a.title.localeCompare(b.title, "ru"));
    return out;
  }, [seg, projects, counterparties, resources]);

  const sections = useMemo(() => {
    const byTitle = (a: Row, b: Row) => a.title.localeCompare(b.title, "ru");
    if (seg !== "all") {
      return rows.length ? [{ key: seg, title: "", rows }] : [];
    }
    const order: { key: Entity; title: string }[] = [
      { key: "project", title: "Проекты" },
      { key: "counterparty", title: "Контрагенты" },
      { key: "resource", title: "Ресурсы" },
    ];
    return order
      .map(({ key, title }) => ({
        key,
        title,
        rows: rows.filter((r) => r.entity === key).sort(byTitle),
      }))
      .filter((s) => s.rows.length > 0);
  }, [seg, rows]);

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
            className="btn btn-primary"
            type="button"
            onClick={() => setAdding((v) => !v)}
            aria-expanded={adding}
          >
            {adding ? "Отмена" : "Добавить"}
          </button>
        </header>

        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}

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
          <button className="btn" type="submit">
            Найти
          </button>
        </form>

        <div className="kb-segs" role="group" aria-label="Фильтр раздела">
          {(
            [
              ["all", "Все", ""],
              ["projects", "Проекты", "kb-seg--project"],
              ["counterparties", "Контрагенты", "kb-seg--counterparty"],
              ["resources", "Ресурсы", "kb-seg--resource"],
            ] as const
          ).map(([id, label, tone]) => (
            <button
              key={id}
              type="button"
              aria-pressed={seg === id}
              className={`kb-seg${tone ? ` ${tone}` : ""}${seg === id ? " is-active" : ""}`}
              onClick={() => changeSeg(id)}
            >
              {tone ? <span className="kb-seg__dot" aria-hidden="true" /> : null}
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
              <>
                <div className="kb-add__row">
                  <label className="field">
                    Тип
                    <select value={typeVal} onChange={(e) => setTypeVal(e.target.value)}>
                      <option value="site">сайт</option>
                      <option value="domain">домен</option>
                      <option value="vps">сервер</option>
                      <option value="panel">панель</option>
                      <option value="bot">бот</option>
                      <option value="bitrix">Битрикс</option>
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
                <details className="kb-details">
                  <summary>URL (необязательно)</summary>
                  <div className="kb-details__body">
                    <label className="field">
                      URL
                      <input
                        value={url}
                        onChange={(e) => setUrl(e.target.value)}
                        placeholder="https://…"
                      />
                    </label>
                  </div>
                </details>
              </>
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

        <div aria-live="polite">
          {loading && rows.length === 0 ? <p className="empty-hint">Загрузка…</p> : null}
          {!loading && rows.length === 0 ? <p className="empty-hint">Ничего не найдено.</p> : null}
        </div>

        {rows.length > 0 ? (
          <div className="kb-index__sections">
            {sections.map((section) => (
              <section key={section.key} className="kb-index-section">
                {section.title ? (
                  <h2 className="kb-index-section__title">{section.title}</h2>
                ) : null}
                <ul className="kb-list">
                  {section.rows.map((row) => (
                    <li key={row.key} className={`kb-row kb-row--${row.entity}`}>
                      <Link
                        href={row.href}
                        className="kb-row__main"
                        title={row.title}
                        aria-label={row.label}
                      >
                        <span className="kb-row__body">
                          <span className="kb-row__title">{row.title}</span>
                          {row.sub ? <span className="kb-row__sub">{row.sub}</span> : null}
                        </span>
                      </Link>
                      {row.actionHref ? (
                        <a
                          className="kb-row__action"
                          href={row.actionHref}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {row.actionLabel}
                        </a>
                      ) : (
                        <span className="kb-row__action kb-row__action--empty" aria-hidden="true" />
                      )}
                      <span className="kb-row__chip">{row.chip}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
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
          <p className="empty-hint" aria-live="polite">
            Загрузка…
          </p>
        </Shell>
      }
    >
      <KnowledgeInner />
    </Suspense>
  );
}
