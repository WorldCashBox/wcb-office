"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { Select } from "@/components/Select";
import { NewClientForm } from "@/components/clients/NewClientForm";
import { api, User } from "@/lib/api";
import {
  CLIENT_STATUS_LABEL,
  CLIENT_STATUS_OPTIONS,
  type ClientList,
  type DirectoryUser,
  type FieldDef,
  type SavedView,
  formatDate,
} from "@/lib/clients";

const PAGE = 25;
type Filters = { q: string; status: string; owner_id: string };
const ALL = "all"; // Select treats "" as nothing chosen
const EMPTY: Filters = { q: "", status: "", owner_id: "" };

export default function ClientsPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [list, setList] = useState<ClientList | null>(null);
  const [owners, setOwners] = useState<DirectoryUser[]>([]);
  const [fields, setFields] = useState<FieldDef[]>([]);
  const [views, setViews] = useState<SavedView[]>([]);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [canWrite, setCanWrite] = useState(false);
  const [canManage, setCanManage] = useState(false);

  useEffect(() => {
    api<User>("/api/v1/auth/me")
      .then(async (me) => {
        if (!me.modules?.includes("clients")) {
          router.replace("/");
          return;
        }
        setUser(me);
        const [dir, defs, vs, st] = await Promise.all([
          api<DirectoryUser[]>("/api/v1/users/directory"),
          api<FieldDef[]>("/api/v1/clients/fields"),
          api<SavedView[]>("/api/v1/clients/views"),
          api<{ level: string; can_manage: boolean }>("/api/v1/clients/settings"),
        ]);
        setOwners(dir);
        setFields(defs);
        setViews(vs);
        setCanWrite(st.level !== "read");
        setCanManage(st.can_manage);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Не удалось загрузить"));
  }, [router]);

  // Debounce the search box.
  useEffect(() => {
    const t = window.setTimeout(() => {
      setFilters((f) => (f.q === query ? f : { ...f, q: query }));
      setOffset(0);
    }, 250);
    return () => window.clearTimeout(t);
  }, [query]);

  const load = useCallback(async () => {
    const p = new URLSearchParams({ limit: String(PAGE), offset: String(offset), sort: "name" });
    if (filters.q) p.set("q", filters.q);
    if (filters.status) p.set("status", filters.status);
    if (filters.owner_id) p.set("owner_id", filters.owner_id);
    try {
      setList(await api<ClientList>(`/api/v1/clients?${p}`));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить");
    }
  }, [filters, offset]);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  function applyView(id: string) {
    const v = views.find((x) => x.id === id);
    if (!v) return;
    const f = { ...EMPTY, ...v.filters } as Filters;
    setQuery(f.q);
    setFilters(f);
    setOffset(0);
  }

  async function saveView() {
    const name = window.prompt("Название вида");
    if (!name?.trim()) return;
    const v = await api<SavedView>("/api/v1/clients/views", {
      method: "POST",
      body: JSON.stringify({ name: name.trim(), filters }),
    });
    setViews((prev) => [...prev, v]);
  }

  async function removeView(id: string) {
    await api(`/api/v1/clients/views/${id}`, { method: "DELETE" });
    setViews((prev) => prev.filter((v) => v.id !== id));
  }

  const hasFilters = !!(filters.q || filters.status || filters.owner_id);
  const total = list?.total ?? 0;
  const ownerOptions = [
    { value: ALL, label: "Все ответственные" },
    ...owners.map((o) => ({ value: o.id, label: o.first_name || o.name })),
  ];
  const statusOptions = [{ value: ALL, label: "Все статусы" }, ...CLIENT_STATUS_OPTIONS];
  const viewOptions = views.map((v) => ({ value: v.id, label: v.name }));

  return (
    <Shell userName={user?.name} userModules={user?.modules} userRole={user?.role} title="Клиенты">
      <div className="clients">
        <div className="clients-toolbar">
          <Link className="btn btn-ghost" href="/clients/maintenance">Плановые работы</Link>
          <input
            className="input clients-toolbar__search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Название, ИНН, контакт или телефон"
            aria-label="Поиск клиентов"
          />
          <Select
            value={filters.status || ALL}
            options={statusOptions}
            aria-label="Статус"
            onChange={(v) => {
              setFilters({ ...filters, status: v === ALL ? "" : v });
              setOffset(0);
            }}
          />
          <Select
            value={filters.owner_id || ALL}
            options={ownerOptions}
            aria-label="Ответственный"
            onChange={(v) => {
              setFilters({ ...filters, owner_id: v === ALL ? "" : v });
              setOffset(0);
            }}
          />
          {hasFilters ? (
            <>
              <button className="btn btn-ghost" type="button" onClick={saveView}>
                Сохранить вид
              </button>
              <button
                className="btn btn-ghost"
                type="button"
                onClick={() => {
                  setQuery("");
                  setFilters(EMPTY);
                  setOffset(0);
                }}
              >
                Сбросить
              </button>
            </>
          ) : null}
          {canManage ? (
            <Link className="btn btn-ghost" href="/clients/settings">
              Настройки
            </Link>
          ) : null}
          {canWrite ? (
            <button className="btn btn-primary clients-toolbar__new" type="button" onClick={() => setCreating(true)}>
              Новый клиент
            </button>
          ) : null}
        </div>

        {viewOptions.length ? (
          <ul className="clients-views" aria-label="Мои виды">
            {views.map((v) => (
              <li key={v.id}>
                <button type="button" className="clients-views__apply" onClick={() => applyView(v.id)}>
                  {v.name}
                </button>
                <button
                  type="button"
                  className="clients-views__remove"
                  aria-label={`Удалить вид ${v.name}`}
                  onClick={() => void removeView(v.id)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}

        {creating ? (
          <NewClientForm
            fields={fields}
            owners={owners}
            meId={user?.id ?? ""}
            onCancel={() => setCreating(false)}
            onCreated={(id) => router.push(`/clients/${id}`)}
          />
        ) : null}

        {list === null && !error ? <p className="muted">Загрузка…</p> : null}

        {list && list.items.length === 0 ? (
          <div className="clients-empty">
            <p>{hasFilters ? "Никого не нашли. Измените поиск или сбросьте фильтры." : "Клиентов пока нет."}</p>
            {!hasFilters && canWrite ? (
              <button className="btn btn-primary" type="button" onClick={() => setCreating(true)}>
                Добавить первого клиента
              </button>
            ) : null}
          </div>
        ) : null}

        {list && list.items.length > 0 ? (
          <div className="fin-table-wrap">
            <table className="fin-table clients-table">
              <thead>
                <tr>
                  <th>Клиент</th>
                  <th>ИНН</th>
                  <th>Статус</th>
                  <th>Ответственный</th>
                  <th>Контакт</th>
                  <th>Последний контакт</th>
                </tr>
              </thead>
              <tbody>
                {list.items.map((c) => (
                  <tr key={c.id}>
                    <td data-label="Клиент">
                      <Link className="clients-table__name" href={`/clients/${c.id}`}>
                        {c.name}
                      </Link>
                    </td>
                    <td data-label="ИНН">{c.inn || "—"}</td>
                    <td data-label="Статус">{CLIENT_STATUS_LABEL[c.status] ?? c.status}</td>
                    <td data-label="Ответственный">{c.owner_name || "—"}</td>
                    <td data-label="Контакт">
                      {c.primary_contact ? (
                        <>
                          {c.primary_contact.name}
                          {c.primary_contact.phone ? <span className="muted clients-table__phone"> {c.primary_contact.phone}</span> : null}
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td data-label="Последний контакт">{formatDate(c.last_interaction_at) || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {list && total > PAGE ? (
          <div className="clients-pager">
            <button
              className="btn btn-ghost"
              type="button"
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - PAGE))}
            >
              Назад
            </button>
            <span className="muted">
              {offset + 1}–{Math.min(offset + PAGE, total)} из {total}
            </span>
            <button
              className="btn btn-ghost"
              type="button"
              disabled={offset + PAGE >= total}
              onClick={() => setOffset(offset + PAGE)}
            >
              Вперёд
            </button>
          </div>
        ) : null}
      </div>
    </Shell>
  );
}
