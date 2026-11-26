"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { tasksFetch } from "@/lib/tasks/api";
import { api } from "@/lib/api";
import type { BoardData, CardData } from "@/lib/tasks/types";

type SearchNavItem = { id: string; label: string; href: string; external?: boolean };
type KbHit = { id: string; name: string; kind: "Проект базы" | "Ресурс" | "Контрагент"; href: string };
type ClientHit = { id: string; name: string; owner_name?: string };

function flattenCards(board: BoardData): Array<CardData & { status: string; project: string }> {
  const projects = new Map(board.projects.map((p) => [p.id, p.title]));
  return board.columns.flatMap((column) => column.cards.map((card) => ({
    ...card,
    status: column.title,
    project: card.projectIds.map((id) => projects.get(id)).filter(Boolean).join(", "),
  })));
}

export function GlobalSearch({ nav }: { nav: SearchNavItem[] }) {
  const router = useRouter();
  const root = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [cards, setCards] = useState<ReturnType<typeof flattenCards>>([]);
  const [kbHits, setKbHits] = useState<KbHit[]>([]);
  const [clientHits, setClientHits] = useState<ClientHit[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || cards.length) return;
    let cancelled = false;
    setLoading(true);
    Promise.all([
      tasksFetch("boards/current", { cache: "no-store" }).then((response) => response.ok ? response.json() as Promise<BoardData> : null),
      api<Array<{ id: string; name: string }>>("/api/v1/knowledge/projects").catch(() => []),
      api<Array<{ id: string; name: string }>>("/api/v1/knowledge/resources").catch(() => []),
      api<Array<{ id: string; name: string }>>("/api/v1/knowledge/counterparties").catch(() => []),
      api<{ items: ClientHit[] }>("/api/v1/clients?limit=100&sort=name").catch(() => ({ items: [] })),
    ])
      .then(([board, projects, resources, counterparties, clients]) => {
        if (cancelled) return;
        if (board) setCards(flattenCards(board));
        setKbHits([
          ...projects.map((item) => ({ ...item, kind: "Проект базы" as const, href: `/kb/projects/${item.id}` })),
          ...resources.map((item) => ({ ...item, kind: "Ресурс" as const, href: `/kb/resources/${item.id}` })),
          ...counterparties.map((item) => ({ ...item, kind: "Контрагент" as const, href: `/kb/counterparties/${item.id}` })),
        ]);
        setClientHits(clients.items ?? []);
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, cards.length]);

  useEffect(() => {
    const close = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const normalized = query.trim().toLocaleLowerCase("ru");
  const results = useMemo(() => {
    if (!normalized) return { navResults: [], taskResults: [], kbResults: [] as KbHit[], clientResults: [] as ClientHit[] };
    const navResults = nav.filter((item) => item.label.toLocaleLowerCase("ru").includes(normalized)).slice(0, 5);
    const taskResults = cards.filter((card) => {
      const haystack = [card.id, card.title, card.clientId, card.project, card.status, ...card.assignees.map((a) => a.name)].join(" ").toLocaleLowerCase("ru");
      return haystack.includes(normalized);
    }).slice(0, 8);
    const kbResults = kbHits.filter((item) => `${item.name} ${item.kind}`.toLocaleLowerCase("ru").includes(normalized)).slice(0, 8);
    const clientResults = clientHits.filter((item) => `${item.name} ${item.owner_name ?? ""}`.toLocaleLowerCase("ru").includes(normalized)).slice(0, 8);
    return { navResults, taskResults, kbResults, clientResults };
  }, [cards, clientHits, kbHits, nav, normalized]);

  function go(href: string) { setOpen(false); setQuery(""); router.push(href); }

  return <div className="global-search" ref={root}>
    <span className="global-search__icon" aria-hidden="true">⌕</span>
    <input
      value={query}
      onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
      onFocus={() => setOpen(true)}
      onKeyDown={(event) => {
        if (event.key === "Escape") { setOpen(false); (event.target as HTMLInputElement).blur(); }
        if (event.key === "Enter" && query.trim()) {
          const exact = cards.find((card) => card.id.toLocaleLowerCase("ru") === normalized);
          if (exact) go(`/tasks?card=${encodeURIComponent(exact.id)}`);
        }
      }}
      placeholder="Поиск по офису"
      aria-label="Поиск по офису"
    />
    {open && query.trim() && <div className="global-search__menu" role="listbox">
      {loading && <div className="global-search__hint">Ищем по задачам…</div>}
      {!loading && !results.navResults.length && !results.taskResults.length && !results.kbResults.length && !results.clientResults.length && <div className="global-search__hint">Ничего не найдено</div>}
      {results.taskResults.length > 0 && <section><h2>Задачи</h2>{results.taskResults.map((card) => <button key={card.id} type="button" className="global-search__result" onClick={() => go(`/tasks?card=${encodeURIComponent(card.id)}`)}><span><strong>{card.title}</strong><small>#{card.id}, {card.status}</small></span><span className="global-search__meta"><small>{card.assignees.map((a) => a.name).join(", ") || "Без исполнителя"}</small><small>{card.dueDate || "Без срока"}</small></span></button>)}</section>}
      {results.kbResults.length > 0 && <section><h2>База знаний</h2>{results.kbResults.map((item) => <button key={`${item.kind}-${item.id}`} type="button" className="global-search__result" onClick={() => go(item.href)}><span><strong>{item.name}</strong><small>{item.kind}</small></span></button>)}</section>}
      {results.clientResults.length > 0 && <section><h2>Клиенты</h2>{results.clientResults.map((item) => <button key={item.id} type="button" className="global-search__result" onClick={() => go(`/clients/${item.id}`)}><span><strong>{item.name}</strong><small>{item.owner_name || "Клиент"}</small></span></button>)}</section>}
      {results.navResults.length > 0 && <section><h2>Разделы</h2>{results.navResults.map((item) => <button key={item.id} type="button" className="global-search__result" onClick={() => item.external ? window.open(item.href, "_blank", "noopener,noreferrer") : go(item.href)}><span><strong>{item.label}</strong><small>{item.href}</small></span></button>)}</section>}
    </div>}
  </div>;
}
