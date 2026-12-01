"use client";
import { DataTable } from "@wcb/ui/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CardData } from "@/lib/tasks/types";
import { columnKind, dueState } from "@/lib/tasks/utils";
import { CLIENT_FIELD, OBJECT_FIELD } from "@/lib/tasks/department";
import { useBoard } from "./BoardProvider";
import { Anchored, EditButton, MultiPicker, SinglePicker } from "./InlineCells";
import { useTableClients } from "./useTableClients";

type ColKey = "title" | "client" | "assignee" | "object" | "due" | "status";
type Row = { card: CardData; status: string; kind: string; values: Record<ColKey, string> };

const COLS: { key: ColKey; label: string; width?: string }[] = [
  { key: "title", label: "Задача", width: "16rem" },
  { key: "client", label: "Клиент", width: "10rem" },
  { key: "assignee", label: "Ответственный", width: "10rem" },
  { key: "object", label: "Объект обслуживания", width: "12rem" },
  { key: "due", label: "Срок", width: "11rem" },
  { key: "status", label: "Статус", width: "9rem" },
];
const EMPTY = "(Пусто)";
const DUE_LABEL: Record<string, string> = { overdue: "просрочена", today: "сегодня", soon: "скоро" };

function formatDue(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00");
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("ru-RU");
}

function Funnel({ label, options, selected, onChange }: {
  label: string; options: string[]; selected: Set<string> | undefined; onChange: (next: Set<string> | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDoc); window.removeEventListener("keydown", onKey); };
  }, [open]);
  const shown = options.filter((o) => o.toLowerCase().includes(q.trim().toLowerCase()));
  const toggle = (o: string) => {
    const cur = new Set(selected ?? options);
    if (cur.has(o)) cur.delete(o); else cur.add(o);
    onChange(cur.size === options.length ? undefined : cur);
  };
  return (
    <span className="tv-funnel" ref={ref}>
      <button type="button" className={`tv-funnel__btn${selected ? " is-on" : ""}`} aria-label={`Фильтр: ${label}`} aria-expanded={open}
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}>
        <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h18l-7 8.5V20l-4-2v-5.5L3 4z" fill="currentColor" /></svg>
      </button>
      {open ? (
        <div className="tv-funnel__menu" role="group" aria-label={`Фильтр: ${label}`} onClick={(e) => e.stopPropagation()}>
          <input className="input tv-funnel__search" placeholder="Поиск" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          <div className="tv-funnel__list">
            {shown.map((o) => (
              <label key={o} className="tv-funnel__item">
                <input type="checkbox" checked={!selected || selected.has(o)} onChange={() => toggle(o)} /> <span>{o}</span>
              </label>
            ))}
            {!shown.length ? <span className="tv-muted">Ничего не найдено</span> : null}
          </div>
          <div className="tv-funnel__foot">
            <button type="button" className="btn-ghost" onClick={() => { onChange(undefined); setOpen(false); }}>Сбросить</button>
          </div>
        </div>
      ) : null}
    </span>
  );
}

export type TableFilters = Partial<Record<ColKey, Set<string>>>;

export function TableView({ colFilters, setColFilters }: {
  colFilters: TableFilters;
  setColFilters: React.Dispatch<React.SetStateAction<TableFilters>>;
}) {
  const { board, boardColumns, myBoardUserId, matchesFilters, selectedCardId, selectCard, openCreate, filters, setFilters, moveCard, updateCard, addAssignee, removeAssignee } = useBoard();
  const clients = useTableClients(board.columns.flatMap(c => c.cards), myBoardUserId);
  const [sort, setSort] = useState<{ key: ColKey; dir: 1 | -1 }>({ key: "due", dir: 1 });
  const boardEmpty = board.columns.every((column) => !column.cards.length);

  const fieldId = (name: string) => board.customFields.find((f) => f.name === name && !f.archived)?.id;
  const clientId = fieldId(CLIENT_FIELD);
  const objectId = fieldId(OBJECT_FIELD);

  const all = useMemo<Row[]>(() => board.columns.flatMap((column) =>
    column.cards.filter(card => matchesFilters(card)).map((card) => ({
      card, status: card.foreign?.statusTitle ?? column.title, kind: columnKind(card.foreign?.statusTitle ?? column.title),
      values: {
        title: card.title,
        client: card.clientId
          ? clients.names[card.id] || (clients.loading ? "Загружаем…" : "Клиент недоступен")
          : (clientId && card.customFieldValues[clientId]) || "",
        assignee: card.assignees.map((a) => a.name).join(", "),
        object: (objectId && card.customFieldValues[objectId]) || "",
        due: formatDue(card.dueDate),
        status: card.foreign?.statusTitle ?? column.title,
      },
    }))), [board.columns, matchesFilters, clientId, objectId, clients.names, clients.loading]);

  /** Объекты, уже указанные у этого клиента. Появятся из справочника клиентов, когда он будет подключён. */
  const objectOptionsFor = (client: string) => {
    const set = new Set<string>();
    for (const r of all) if (r.values.object && (!client || r.values.client === client)) set.add(r.values.object);
    return [...set].sort((a, b) => a.localeCompare(b, "ru")).map((v) => ({ value: v, label: v }));
  };

  const setFieldValue = (card: CardData, patch: Record<string, string>) => {
    void updateCard(card.id, { customFieldValues: { ...card.customFieldValues, ...patch } });
  };

  const statusOptions = boardColumns.map((c) => ({ value: c.id, label: c.title }));

  const options = useMemo(() => {
    const out = {} as Record<ColKey, string[]>;
    for (const c of COLS) out[c.key] = [...new Set(all.map((r) => r.values[c.key] || EMPTY))].sort((a, b) => a.localeCompare(b, "ru"));
    return out;
  }, [all]);

  const rows = useMemo(() => {
    const list = all.filter((r) => COLS.every((c) => {
      const sel = colFilters[c.key];
      return !sel || sel.has(r.values[c.key] || EMPTY);
    }));
    const val = (r: Row) => sort.key === "due" ? r.card.dueDate || "9999-99-99" : r.values[sort.key].toLowerCase();
    return list.sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
  }, [all, colFilters, sort]);

  return (
    <div className="tv">
      <DataTable className="tv-card" label="Задачи" footer={!rows.length ? (
          <div className="tv-empty">
            <p className="tv-empty__title">{boardEmpty ? "Задач пока нет" : "По этим условиям задач нет"}</p>
            {filters.search.trim() ? (
              <button type="button" className="btn-ghost" onClick={() => setFilters({ search: "" })}>Очистить поиск</button>
            ) : boardEmpty ? (
              <button type="button" className="board-toolbar__new" onClick={() => openCreate({ kind: "task" })}>Создать первую задачу</button>
            ) : null}
          </div>
        ) : null} header={
              <tr>
                <th className="tv-stripe-col" aria-hidden />
                {COLS.map((c) => (
                  <th key={c.key} scope="col" style={c.width ? { width: c.width } : undefined}
                    aria-sort={sort.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
                    <span className="tv-th">
                      <button type="button" className="tv-sort"
                        onClick={() => setSort((s) => ({ key: c.key, dir: s.key === c.key ? (s.dir === 1 ? -1 : 1) : 1 }))}>
                        {c.label}{sort.key === c.key ? (sort.dir === 1 ? " ▲" : " ▼") : ""}
                      </button>
                      <Funnel label={c.label} options={options[c.key]} selected={colFilters[c.key]}
                        onChange={(next) => setColFilters((f) => { const n = { ...f }; if (next) n[c.key] = next; else delete n[c.key]; return n; })} />
                    </span>
                  </th>
                ))}
              </tr>
            }>
              {rows.map(({ card, status, kind, values }) => {
                const done = kind === "done";
                const due = done ? null : dueState(card.dueDate);
                return (
                  <tr key={card.id} className={`tv-row${due === "overdue" ? " is-overdue" : ""}${done ? " is-done" : ""}`} onClick={() => selectCard(card.id)}>
                    <td className={`tv-stripe tv-stripe-${due ?? (done ? "done" : "none")}`} aria-hidden />
                    <td className="tv-cell tv-title"><button type="button" className="tv-open" title={card.title}
                      aria-current={selectedCardId === card.id ? "true" : undefined}
                      onClick={(e) => { e.stopPropagation(); selectCard(card.id); }}>{card.title}</button>{card.stale ? <span className="board-chip">Без обновлений</span> : null}</td>
                    <td className="tv-cell" title={values.client}>
                      <span className="tv-edit">
                        <span className="tv-edit__text">{values.client || <span className="tv-muted">Не указан</span>}</span>
                        {!card.foreign && clients.options !== null ? (
                          <Anchored label="Клиент" trigger={(t) => <EditButton label="Изменить клиента" {...t} />}>
                            {(close) => <SinglePicker label="Клиент" options={[{ value: "", label: "Без клиента" }, ...clients.options!]} value={card.clientId ?? ""} close={close}
                              onPick={(v) => { void updateCard(card.id, {
                                clientId: v || null,
                                ...(clientId ? { customFieldValues: { ...card.customFieldValues, [clientId]: "" } } : {}),
                              }); }} />}
                          </Anchored>
                        ) : null}
                      </span>
                    </td>
                    <td className="tv-cell" title={values.assignee}>
                      <span className="tv-edit">
                        <span className="tv-edit__text">
                          {card.assignees.length ? card.assignees.map((a, i) => (
                            <span key={a.id}>{i ? ", " : ""}<button type="button" className="tv-person" title={`Показать заявки: ${a.name}`}
                              onClick={(e) => { e.stopPropagation(); setFilters({ assigneeId: a.id }); }}>{a.name}</button></span>
                          )) : <span className="tv-muted">Без исполнителя</span>}
                        </span>
                        {!card.foreign ? <Anchored label="Ответственные" trigger={(t) => <EditButton label="Изменить ответственных" {...t} />}>
                          {() => <MultiPicker label="Ответственные" options={board.users.map((u) => ({ value: u.id, label: u.name }))}
                            selected={new Set(card.assignees.map((a) => a.id))}
                            onToggle={(id, on) => { if (on) void addAssignee(card.id, id); else void removeAssignee(card.id, id); }} />}
                        </Anchored> : null}
                      </span>
                    </td>
                    <td className="tv-cell" title={values.object}>
                      <span className="tv-edit">
                        <span className="tv-edit__text">{values.object || <span className="tv-muted">Не указан</span>}</span>
                        {objectId && !card.foreign ? (
                          <Anchored label="Объект обслуживания" trigger={(t) => <EditButton label="Изменить объект обслуживания" {...t} />}>
                            {(close) => <SinglePicker label="Объект обслуживания" options={objectOptionsFor(values.client)} value={values.object} close={close}
                              onPick={(v) => setFieldValue(card, { [objectId]: v })} onCreate={(v) => setFieldValue(card, { [objectId]: v })} />}
                          </Anchored>
                        ) : null}
                      </span>
                    </td>
                    <td className={`tv-cell ${due ? `tv-due is-${due}` : "tv-muted"}`} title={due ? DUE_LABEL[due] : undefined}>{due === "overdue" ? "Просрочено " : ""}{values.due || "Без срока"}</td>
                    <td className="tv-cell">
                      {card.foreign ? <span className={`tv-status is-${kind}`} title={`Задачу ведёт ${card.foreign.departmentTitle}`}>{status}</span> : <Anchored label="Статус" trigger={(t) => (
                        <button type="button" className={`tv-status tv-status--btn is-${kind}`} aria-expanded={t.open} onClick={t.onClick}>{status}</button>
                      )}>
                        {(close) => <SinglePicker label="Статус" options={statusOptions} value={card.columnId} close={close}
                          onPick={(colId) => {
                            if (colId === card.columnId) return;
                            const target = boardColumns.find((c) => c.id === colId);
                            void moveCard(card.id, colId, target ? target.cards.length : 0);
                          }} />}
                      </Anchored>}
                      {card.foreign ? <small className="tv-muted" style={{ display: "block" }}>{card.foreign.departmentTitle}</small> : null}
                    </td>
                  </tr>
                );
              })}
            </DataTable>

      {rows.length ? <p className="tv-total">Всего: {rows.length}</p> : null}
    </div>
  );
}
