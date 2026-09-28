"use client";

import { FormEvent, Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Shell } from "@/components/Shell";
import { KbMap } from "@/components/kb/KbMap";
import { StackKindFilters } from "@/components/kb/StackKindFilters";
import { StackCatalog } from "@/components/kb/StackCatalog";
import { api, User } from "@/lib/api";
import { canAccessDogfoodModule } from "@/lib/org-gates";
import { rememberRecent } from "@/lib/recent";
import {
  Counterparty,
  cpTypeLabel,
  GraphData,
  Project,
  Resource,
  resourceTypeLabel,
  roleLabel,
  SCOPE_LABELS,
  SCOPE_OPTIONS,
  SCOPE_ORDER,
} from "@/lib/kb";
import Link from "next/link";

type Seg = "stacks" | "places" | "map";

const CP_CABINET: Record<string, { href: string; label: string }> = {
  beget: { href: "https://cp.beget.com", label: "Кабинет" },
  "reg.ru": { href: "https://www.reg.ru/user/", label: "Кабинет" },
  wazzup: { href: "https://app.wazzup24.com", label: "Кабинет" },
};

function KnowledgeInner() {
  const params = useSearchParams();
  const router = useRouter();
  const initialQ = params.get("q") || "";
  const rawTab = params.get("tab") || "stacks";
  const initialSeg: Seg =
    rawTab === "places" || rawTab === "counterparties"
      ? "places"
      : rawTab === "map"
        ? "map"
        : "stacks";

  const [user, setUser] = useState<User | null>(null);
  const [counterparties, setCounterparties] = useState<Counterparty[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [resources, setResources] = useState<Resource[]>([]);
  const [graph, setGraph] = useState<GraphData | null>(null);
  const [graphLoading, setGraphLoading] = useState(false);
  const [q, setQ] = useState(initialQ);
  const [seg, setSeg] = useState<Seg>(initialSeg);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [addKind, setAddKind] = useState<"project" | "counterparty" | "resource">("resource");
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [summary, setSummary] = useState("");
  const [purpose, setPurpose] = useState("");
  const [typeVal, setTypeVal] = useState("site");
  const [scopeVal, setScopeVal] = useState("internal");
  const [kindFilter, setKindFilter] = useState("all");
  const [projectId, setProjectId] = useState("");
  const [loading, setLoading] = useState(true);
  const [searchHits, setSearchHits] = useState({ projects: 0, places: 0, resources: 0 });

  async function load(search = q) {
    setLoading(true);
    const qs = search ? `?q=${encodeURIComponent(search)}` : "";
    try {
      const u = await api<User>("/api/v1/auth/me");
      setUser(u);
      if (!canAccessDogfoodModule(u, "knowledge")) {
        setCounterparties([]);
        setProjects([]);
        setResources([]);
        setError("");
        return;
      }

      const requests: [
        Promise<Counterparty[]>,
        Promise<Project[]>,
        Promise<Resource[]>,
        Promise<Project[] | null>,
      ] = [
        api<Counterparty[]>(`/api/v1/knowledge/counterparties${qs}`),
        api<Project[]>(`/api/v1/knowledge/projects${qs}`),
        api<Resource[]>(`/api/v1/knowledge/resources${qs}`),
        search.trim()
          ? api<Project[]>("/api/v1/knowledge/projects")
          : Promise.resolve(null),
      ];
      const [cps, projsMatched, res, allProjects] = await Promise.all(requests);

      const byId = new Map<string, Project>();
      for (const p of projsMatched) byId.set(p.id, p);
      if (allProjects) {
        const needed = new Set(
          res.map((r) => r.project_id).filter((id): id is string => Boolean(id))
        );
        for (const p of allProjects) {
          if (needed.has(p.id)) byId.set(p.id, p);
        }
      }

      setCounterparties(cps);
      setProjects([...byId.values()]);
      setResources(res);
      setSearchHits({
        projects: projsMatched.length,
        places: cps.length,
        resources: res.length,
      });
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  async function loadGraph(force = false) {
    if (graph && !force) return;
    if (graphLoading) return;
    setGraphLoading(true);
    try {
      const g = await api<GraphData>("/api/v1/knowledge/graph");
      setGraph(g);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setGraphLoading(false);
    }
  }

  useEffect(() => {
    rememberRecent({ id: "knowledge", label: "База", href: "/kb", external: false });
    const fromUrl = params.get("q") || "";
    const tab = params.get("tab") || "stacks";
    setQ(fromUrl);
    setSeg(
      tab === "places" || tab === "counterparties"
        ? "places"
        : tab === "map"
          ? "map"
          : "stacks"
    );
    load(fromUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  useEffect(() => {
    if (seg === "map") loadGraph();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seg]);

  useEffect(() => {
    document.title = "База — WorldCashbox Офис";
  }, []);

  function syncUrl(nextQ: string, nextSeg: Seg) {
    const sp = new URLSearchParams();
    if (nextQ.trim()) sp.set("q", nextQ.trim());
    if (nextSeg !== "stacks") sp.set("tab", nextSeg);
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
        body: JSON.stringify({ name, kind: typeVal, scope: scopeVal, summary, purpose }),
      });
    } else if (addKind === "counterparty") {
      await api("/api/v1/knowledge/counterparties", {
        method: "POST",
        body: JSON.stringify({
          name,
          type: typeVal || "partner",
          summary,
          purpose,
        }),
      });
    } else {
      await api("/api/v1/knowledge/resources", {
        method: "POST",
        body: JSON.stringify({
          name,
          url,
          type: typeVal,
          summary,
          purpose,
          is_ours: true,
          project_id: projectId || null,
        }),
      });
    }
    setName("");
    setUrl("");
    setSummary("");
    setPurpose("");
    setProjectId("");
    setAdding(false);
    setGraph(null);
    await load();
    if (seg === "map") await loadGraph(true);
  }

  const stacks = useMemo(() => {
    const byProject = new Map<string, Resource[]>();
    for (const r of resources) {
      if (!r.project_id) continue;
      const list = byProject.get(r.project_id) || [];
      list.push(r);
      byProject.set(r.project_id, list);
    }
    return projects
      .map((p) => ({
        project: p,
        resources: (byProject.get(p.id) || []).sort((a, b) => {
          const ao = a.stack_order ?? 0;
          const bo = b.stack_order ?? 0;
          if (ao !== bo) return ao - bo;
          return a.name.localeCompare(b.name, "ru");
        }),
      }))
      .sort((a, b) => a.project.name.localeCompare(b.project.name, "ru"));
  }, [projects, resources]);

  const placeCards = useMemo(() => {
    const counts = new Map<string, Record<string, number>>();
    for (const r of resources) {
      for (const link of r.outbound_links || []) {
        if (!link.counterparty_id) continue;
        const bag = counts.get(link.counterparty_id) || {};
        bag[link.role] = (bag[link.role] || 0) + 1;
        counts.set(link.counterparty_id, bag);
      }
    }
    return counterparties
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, "ru"))
      .map((c) => {
        const bag = counts.get(c.id) || {};
        const parts = Object.entries(bag).map(
          ([role, n]) => `${roleLabel(role, true)}: ${n}`
        );
        return { cp: c, parts };
      });
  }, [counterparties, resources]);

  const orphanResources = useMemo(
    () => resources.filter((r) => !r.project_id).sort((a, b) => a.name.localeCompare(b.name, "ru")),
    [resources]
  );

  const filteredStacks = useMemo(() => {
    if (kindFilter === "all") return stacks;
    return stacks.filter(({ project }) => project.kind === kindFilter);
  }, [stacks, kindFilter]);

  const stackSections = useMemo(() => {
    const byScope = new Map<string, typeof stacks>();
    for (const entry of filteredStacks) {
      const scope = entry.project.scope || "internal";
      const list = byScope.get(scope) || [];
      list.push(entry);
      byScope.set(scope, list);
    }
    return SCOPE_ORDER.map((scope) => ({
      scope,
      label: SCOPE_LABELS[scope] || scope,
      stacks: byScope.get(scope) || [],
    })).filter((section) => section.stacks.length > 0);
  }, [filteredStacks]);

  if (user && !canAccessDogfoodModule(user, "knowledge")) {
    return (
      <Shell userName={user.name} userModules={user.modules} userRole={user.role}>
        <div className="people-denied" role="status">
          <p className="people-denied__title">Только для WorldCash</p>
          <p className="people-denied__text">База знаний доступна только организации WorldCash.</p>
        </div>
      </Shell>
    );
  }

  return (
    <Shell userName={user?.name} userModules={user?.modules} userRole={user?.role}>
      <div className="kb-index">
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
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => setAdding((v) => !v)}
            aria-expanded={adding}
          >
            {adding ? "Отмена" : "Добавить"}
          </button>
        </form>

        <div className="kb-segs" role="group" aria-label="Режим просмотра">
          {(
            [
              ["stacks", "Стеки", "kb-seg--project", stacks.length],
              ["places", "Площадки", "kb-seg--counterparty", counterparties.length],
              ["map", "Карта", "kb-seg--resource", graph?.nodes.length || 0],
            ] as const
          ).map(([id, label, tone, n]) => (
            <button
              key={id}
              type="button"
              aria-pressed={seg === id}
              className={`kb-seg ${tone}${seg === id ? " is-active" : ""}`}
              onClick={() => changeSeg(id)}
            >
              {label}
              <span className="kb-seg__n">{n}</span>
            </button>
          ))}
        </div>

        {q.trim() && !loading ? (
          <p className="muted kb-search-hint" role="status">
            Найдено: проекты {searchHits.projects}, ресурсы {searchHits.resources}, площадки{" "}
            {searchHits.places}
            {seg === "stacks" && stacks.length === 0 && searchHits.places > 0
              ? ". Откройте вкладку «Площадки»."
              : ""}
            {seg === "places" && counterparties.length === 0 && searchHits.resources > 0
              ? ". Откройте вкладку «Стеки»."
              : ""}
          </p>
        ) : null}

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
                  <option value="counterparty">Площадка</option>
                </select>
              </label>
              <label className="field">
                Название
                <input value={name} onChange={(e) => setName(e.target.value)} required />
              </label>
            </div>
            <div className="kb-add__row">
              <label className="field">
                Что это
                <input
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder="одна строка"
                />
              </label>
              <label className="field">
                Зачем
                <input
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  placeholder="зачем нам"
                />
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
              <>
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
                <label className="field">
                  Раздел
                  <select value={scopeVal} onChange={(e) => setScopeVal(e.target.value)}>
                    {SCOPE_OPTIONS.map(({ value, label }) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              </>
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
          {loading && projects.length === 0 && counterparties.length === 0 ? (
            <p className="empty-hint">Загрузка…</p>
          ) : null}
        </div>

        {seg === "stacks" ? (
          <div className="kb-stacks">
            <StackKindFilters value={kindFilter} onChange={setKindFilter} />
            {!loading && stacks.length === 0 ? (
              <p className="empty-hint">Нет проектов.</p>
            ) : null}
            {!loading && stacks.length > 0 ? (
              <StackCatalog
                sections={stackSections}
                shown={filteredStacks.length}
                total={stacks.length}
              />
            ) : null}
            {orphanResources.length > 0 ? (
              <section className="kb-block">
                <h2 className="section-title">Вне проектов</h2>
                <ul className="kb-plain-list">
                  {orphanResources.map((r) => (
                    <li key={r.id}>
                      <Link href={`/kb/resources/${r.id}`}>{r.name}</Link>
                      <span className="kb-plain-list__meta">{resourceTypeLabel(r.type)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        ) : null}

        {seg === "places" ? (
          <ul className="kb-place-list">
            {!loading && placeCards.length === 0 ? (
              <li>
                <p className="empty-hint">Нет площадок.</p>
              </li>
            ) : null}
            {placeCards.map(({ cp, parts }) => {
              const cabinet = CP_CABINET[cp.name.trim().toLowerCase()];
              return (
                <li key={cp.id} className="kb-place">
                  <Link href={`/kb/counterparties/${cp.id}`} className="kb-place__main">
                    <h2 className="kb-place__title">{cp.name}</h2>
                    <p className="kb-place__summary">
                      {cp.summary || cpTypeLabel(cp.type)}
                      {cp.purpose ? `: ${cp.purpose}` : ""}
                    </p>
                    {parts.length > 0 ? (
                      <p className="kb-place__meta">
                        {parts.map((part) => (
                          <span key={part} className="kb-place__meta-line">
                            {part}
                          </span>
                        ))}
                      </p>
                    ) : null}
                  </Link>
                  {cabinet ? (
                    <a
                      className="kb-stack__action"
                      href={cabinet.href}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {cabinet.label}
                    </a>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}

        {seg === "map" ? (
          graph ? (
            <KbMap graph={graph} />
          ) : (
            <div className="kb-map-loading">
              <p className="empty-hint">{graphLoading ? "Загрузка карты…" : "Карта не загружена."}</p>
              {!graphLoading ? (
                <button type="button" className="btn" onClick={() => loadGraph(true)}>
                  Загрузить карту
                </button>
              ) : null}
            </div>
          )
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
