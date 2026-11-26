"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { tasksFetch } from "@/lib/tasks/api";
import { api } from "@/lib/api";
import type { BoardData, CardData } from "@/lib/tasks/types";

type SearchNavItem = { id: string; label: string; href: string; external?: boolean };
type KbHit = { id: string; name: string; kind: "Проект базы" | "Ресурс" | "Контрагент"; href: string };
type ClientHit = { id: string; name: string; owner_name?: string };
type AnalyticsHit = { key: string; domain: string };
type DealHit = { id: string; title: string; client: string; owner_name: string; stage: string };

function flattenCards(board: BoardData): Array<CardData & { status: string; project: string }> {
  const projects = new Map(board.projects.map((p) => [p.id, p.title]));
  return board.columns.flatMap((column) => column.cards.map((card) => ({
    ...card,
    status: column.title,
    project: (card.projectIds?.length ? card.projectIds : card.projectId ? [card.projectId] : []).map((id) => projects.get(id)).filter(Boolean).join(", "),
  })));
}

export function GlobalSearch({ nav }: { nav: SearchNavItem[] }) {
  const router = useRouter();
  const root = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [cards, setCards] = useState<ReturnType<typeof flattenCards>>([]);
  const [kbHits, setKbHits] = useState<KbHit[]>([]);
  const [clientHits, setClientHits] = useState<ClientHit[]>([]);
  const [analyticsHits, setAnalyticsHits] = useState<AnalyticsHit[]>([]);
  const [deals, setDeals] = useState<DealHit[]>([]);
  const [allDepartments, setAllDepartments] = useState(false);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    Promise.all([
      tasksFetch("boards/departments").then(async (response) => {
        if (!response.ok) return { board: null, all: false };
        const access = await response.json() as { canSwitch: boolean };
        const boardResponse = access.canSwitch
          ? await fetch("/api/tasks/boards/current", { headers: { "x-tasks-department": "all" }, credentials: "include", cache: "no-store" })
          : await tasksFetch("boards/current", { cache: "no-store" });
        return { board: boardResponse.ok ? await boardResponse.json() as BoardData : null, all: access.canSwitch };
      }).catch(() => ({ board: null, all: false })),
      api<Array<{ id: string; name: string }>>("/api/v1/knowledge/projects").catch(() => []),
      api<Array<{ id: string; name: string }>>("/api/v1/knowledge/resources").catch(() => []),
      api<Array<{ id: string; name: string }>>("/api/v1/knowledge/counterparties").catch(() => []),
      nav.some((item) => item.id === "analytics") ? api<{ sites: AnalyticsHit[] }>("/api/v1/yandex/overview?days=7").catch(() => ({ sites: [] })) : Promise.resolve({ sites: [] }),
      api<DealHit[]>("/api/v1/deals").catch(() => []),
    ])
      .then(([taskData, projects, resources, counterparties, analytics, dealData]) => {
        if (cancelled) return;
        setCards(taskData.board ? flattenCards(taskData.board) : []);
        setAllDepartments(taskData.all);
        setDeals(dealData);
        setAnalyticsHits(analytics.sites ?? []);
        setKbHits([
          ...projects.map((item) => ({ ...item, kind: "Проект базы" as const, href: `/kb/projects/${item.id}` })),
          ...resources.map((item) => ({ ...item, kind: "Ресурс" as const, href: `/kb/resources/${item.id}` })),
          ...counterparties.map((item) => ({ ...item, kind: "Контрагент" as const, href: `/kb/counterparties/${item.id}` })),
        ]);
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open]);

  useEffect(() => {
    const q = query.trim();
    if (!open || !q) { setClientHits([]); return; }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api<{ items: ClientHit[] }>(`/api/v1/clients?limit=100&q=${encodeURIComponent(q)}`)
        .then((result) => { if (!cancelled) setClientHits(result.items ?? []); })
        .catch(() => { if (!cancelled) setClientHits([]); });
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [open, query]);

  useEffect(() => {
    const close = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) { setOpen(false); setMobileOpen(false); } };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const normalized = query.trim().toLocaleLowerCase("ru");
  const results = useMemo(() => {
    if (!normalized) return { navResults: [], taskResults: [], kbResults: [] as KbHit[], clientResults: [] as ClientHit[], analyticsResults: [] as AnalyticsHit[], dealResults: [] as DealHit[] };
    const navResults = nav.filter((item) => item.label.toLocaleLowerCase("ru").includes(normalized)).slice(0, 5);
    const taskResults = cards.filter((card) => {
      const clientName = clientHits.find((client) => client.id === card.clientId)?.name;
      const haystack = [card.id, card.title, card.clientId, clientName, card.project, card.status, ...(card.assignees ?? []).map((a) => a.name)].join(" ").toLocaleLowerCase("ru");
      return haystack.includes(normalized);
    }).slice(0, 8);
    const kbResults = kbHits.filter((item) => `${item.name} ${item.kind}`.toLocaleLowerCase("ru").includes(normalized)).slice(0, 8);
    const clientResults = clientHits.slice(0, 8);
    const analyticsResults = analyticsHits.filter((site) => site.domain.toLocaleLowerCase("ru").includes(normalized)).slice(0, 8);
    const dealResults = deals.filter((deal) => [deal.title, deal.client, deal.owner_name, deal.id].join(" ").toLocaleLowerCase("ru").includes(normalized)).slice(0, 8);
    return { navResults, taskResults, kbResults, clientResults, analyticsResults, dealResults };
  }, [analyticsHits, cards, clientHits, deals, kbHits, nav, normalized]);

  function go(href: string) { setOpen(false); setMobileOpen(false); setQuery(""); if (href.startsWith("/tasks?") || href.startsWith("/analytics?") || href.startsWith("/deals?")) window.location.assign(href); else router.push(href); }
  function taskHref(id: string) { return `/tasks?card=${encodeURIComponent(id)}${allDepartments ? "&department=all" : ""}`; }

  return <div className={`global-search${mobileOpen ? " is-mobile-open" : ""}`} ref={root}>
    <button type="button" className="global-search__toggle" aria-label="Открыть поиск" onClick={() => { setMobileOpen(true); setOpen(true); window.setTimeout(() => input.current?.focus(), 0); }}>⌕</button>
    <span className="global-search__icon" aria-hidden="true">⌕</span>
    <input
      ref={input}
      value={query}
      onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
      onFocus={() => setOpen(true)}
      onKeyDown={(event) => {
        if (event.key === "Escape") { setOpen(false); setMobileOpen(false); (event.target as HTMLInputElement).blur(); }
        if (event.key === "Enter" && query.trim()) {
          const exact = cards.find((card) => card.id.toLocaleLowerCase("ru") === normalized);
          if (exact) go(taskHref(exact.id));
        }
      }}
      placeholder="Поиск по офису"
      aria-label="Поиск по офису"
    />
    {open && query.trim() && <div className="global-search__menu" role="listbox">
      {loading && <div className="global-search__hint">Ищем по задачам…</div>}
      {!loading && !results.navResults.length && !results.taskResults.length && !results.kbResults.length && !results.clientResults.length && !results.analyticsResults.length && !results.dealResults.length && <div className="global-search__hint">Ничего не найдено</div>}
      {results.taskResults.length > 0 && <section><h2>Задачи</h2>{results.taskResults.map((card) => <button key={card.id} type="button" className="global-search__result" onClick={() => go(taskHref(card.id))}><span><strong>{card.title}</strong><small>#{card.id}, {card.status}</small></span><span className="global-search__meta"><small>{card.assignees.map((a) => a.name).join(", ") || "Без исполнителя"}</small><small>{card.dueDate || "Без срока"}</small></span></button>)}</section>}
      {results.kbResults.length > 0 && <section><h2>База знаний</h2>{results.kbResults.map((item) => <button key={`${item.kind}-${item.id}`} type="button" className="global-search__result" onClick={() => go(item.href)}><span><strong>{item.name}</strong><small>{item.kind}</small></span></button>)}</section>}
      {results.clientResults.length > 0 && <section><h2>Клиенты</h2>{results.clientResults.map((item) => <button key={item.id} type="button" className="global-search__result" onClick={() => go(`/clients/${item.id}`)}><span><strong>{item.name}</strong><small>{item.owner_name || "Клиент"}</small></span></button>)}</section>}
      {results.analyticsResults.length > 0 && <section><h2>Аналитика</h2>{results.analyticsResults.map((site) => <button key={site.key} type="button" className="global-search__result" onClick={() => go(`/analytics?site=${encodeURIComponent(site.key)}`)}><span><strong>{site.domain}</strong><small>Аналитика сайта</small></span></button>)}</section>}
      {results.dealResults.length > 0 && <section><h2>Сделки</h2>{results.dealResults.map((deal) => <button key={deal.id} type="button" className="global-search__result" onClick={() => go(`/deals?deal=${encodeURIComponent(deal.id)}`)}><span><strong>{deal.title}</strong><small>{deal.client}</small></span></button>)}</section>}
      {results.navResults.length > 0 && <section><h2>Разделы</h2>{results.navResults.map((item) => <button key={item.id} type="button" className="global-search__result" onClick={() => item.external ? window.open(item.href, "_blank", "noopener,noreferrer") : go(item.href)}><span><strong>{item.label}</strong><small>{item.href}</small></span></button>)}</section>}
    </div>}
  </div>;
}
