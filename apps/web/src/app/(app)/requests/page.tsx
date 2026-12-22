"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { requestFeed, type Batch, type Located } from "@/lib/request-feed";
import styles from "./inbox.module.css";

const endpoint = "/api/v1/requests";
const states = {
  new: "Новая",
  working: "В работе",
  done: "Обработана",
  spam: "Спам",
};
const forms: Record<string, string> = {
  consultation: "Консультация",
  request: "Заявка",
  callback: "Обратный звонок",
  equipment: "Подбор оборудования",
  product: "Заявка на товар",
};
type Ref = { id: string; name: string };
type Entry = {
  id: string;
  revision: number;
  status: keyof typeof states;
  created_at: string;
  payload: {
    name: string;
    phone: string;
    email?: string;
    comment?: string;
    city?: string;
    conversationId?: string;
    formType?: string;
    productName?: string;
    productSlug?: string;
    sourcePage?: string;
    serviceTopic?: string;
    crmOk?: boolean;
    emailOk?: boolean;
  };
  client?: Ref;
  product?: Ref;
  task?: { id: string; department: string };
};
type Row = Located<Entry>;
type Config = { sources: Ref[]; modules: string[] };
type Save = (fields: object, task?: boolean) => void;

function title({ payload: p }: Row) {
  return [
    forms[p.formType || ""] || "Обращение",
    p.productName || p.productSlug,
    p.serviceTopic,
  ]
    .filter(Boolean)
    .join(" · ");
}

function Lookup({
  kind,
  current,
  save,
}: {
  kind: "clients" | "products";
  current?: Ref;
  save: Save;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Ref[]>();
  const [error, setError] = useState(false);
  const label = kind === "clients" ? "Клиент" : "Товар";
  const field = kind === "clients" ? "client_id" : "product_id";
  useEffect(() => {
    let active = true;
    setResults(undefined);
    setError(false);
    const timer = setTimeout(async () => {
      if (!query.trim()) return;
      try {
        const data = await api<{ items: Ref[] }>(
          "/api/v1/" + kind + "?limit=8&q=" + encodeURIComponent(query.trim()),
        );
        if (active) setResults(data.items);
      } catch {
        if (active) setError(true);
      }
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [kind, query]);
  return (
    <section>
      <strong>{label}</strong>
      {current ? (
        <div className={styles.bar}>
          {kind === "clients" ? (
            <Link href={"/clients/" + current.id}>{current.name}</Link>
          ) : (
            current.name
          )}
          <button onClick={() => save({ [field]: null })}>Отвязать</button>
        </div>
      ) : (
        <>
          <input
            aria-label={label}
            placeholder="Поиск по названию"
            maxLength={200}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {error && <p>Поиск недоступен</p>}
          {results?.length === 0 && <p>Совпадений нет</p>}
          {results?.map((item) => (
            <button key={item.id} onClick={() => save({ [field]: item.id })}>
              {item.name}
            </button>
          ))}
        </>
      )}
    </section>
  );
}

function Details({
  row,
  modules,
  save,
}: {
  row: Row;
  modules: string[];
  save: Save;
}) {
  const p = row.payload;
  return (
    <div className={styles.details}>
      <section>
        <strong>{p.name}</strong>
        <div>{[p.phone, p.email, p.city].filter(Boolean).join(" · ")}</div>
        <p>{p.comment}</p>
        {modules.includes("sites") &&
          row.source.id.startsWith("site-") &&
          p.conversationId && (
            <Link
              href={
                "/chatbots?site=" +
                encodeURIComponent(row.source.id.slice(5)) +
                "&conversation=" +
                encodeURIComponent(p.conversationId)
              }
            >
              Открыть диалог
            </Link>
          )}
        {p.sourcePage && <small>{p.sourcePage}</small>}
        {p.crmOk != null && (
          <small>CRM · {p.crmOk ? "Доставлено" : "Ошибка"}</small>
        )}
        {p.emailOk != null && (
          <small>Почта · {p.emailOk ? "Доставлено" : "Ошибка"}</small>
        )}
        <label>
          Статус{" "}
          <select
            value={row.status}
            onChange={(e) => save({ status: e.target.value })}
          >
            {Object.entries(states).map(([v, n]) => (
              <option key={v} value={v}>
                {n}
              </option>
            ))}
          </select>
        </label>
      </section>
      <div>
        {modules.includes("clients") && (
          <Lookup kind="clients" current={row.client} save={save} />
        )}
        {modules.includes("products") && (
          <Lookup kind="products" current={row.product} save={save} />
        )}
        {row.task ? (
          <Link
            href={
              "/tasks?card=" +
              encodeURIComponent(row.task.id) +
              "&department=" +
              row.task.department
            }
          >
            Открыть задачу →
          </Link>
        ) : (
          modules.includes("board") &&
          ["new", "working"].includes(row.status) && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                save(Object.fromEntries(new FormData(e.currentTarget)), true);
              }}
            >
              <strong>Передать в задачи</strong>
              <input
                name="title"
                aria-label="Название задачи"
                required
                maxLength={200}
                defaultValue={(title(row) + " · " + p.name).slice(0, 200)}
              />
              <select
                name="department"
                aria-label="Отдел"
                defaultValue="engineering"
              >
                <option value="engineering">Инженеры</option>
                <option value="managers">Менеджеры</option>
                <option value="marketing">Маркетинг</option>
                <option value="development">Разработка</option>
              </select>
              <small>В задачу попадут контакты и текст обращения.</small>
              <button className={styles.primary}>
                Создать задачу и обработать заявку
              </button>
            </form>
          )
        )}
      </div>
    </div>
  );
}

export default function Inbox() {
  const [config, setConfig] = useState<Config>();
  const [rows, setRows] = useState<Row[]>([]);

  const [more, setMore] = useState(false);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [appending, setAppending] = useState(false);
  const next = useRef<ReturnType<typeof requestFeed<Entry>> | null>(null);
  const [source, setSource] = useState("sites");
  const [status, setStatus] = useState("");
  const [focused, focusInquiry] = useState(false);
  const [open, setOpen] = useState("");
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim().toLowerCase()), 350);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    next.current = null;
    setLoading(true);
    setAppending(false);
    async function load() {
      const cfg = await api<Config>(endpoint, { signal });
      const selected =
        source === "sites" && !cfg.sources.some((s) => s.id.startsWith("site-"))
          ? "manual"
          : source || "all";
      const inquiry = new URLSearchParams(location.search).get("inquiry");
      focusInquiry(!!inquiry);
      const digits = search.replace(/\D/g, "");
      const feed = requestFeed<Entry>(
        cfg.sources,
        (offset) =>
          api<Batch<Entry>>(
            endpoint +
              "/" +
              selected +
              "?offset=" +
              offset +
              (inquiry ? "&inquiry=" + encodeURIComponent(inquiry) : "") +
              (status ? "&status=" + status : ""),
            { signal },
          ),
        (row) => {
          if (status && status !== row.status) return false;
          if (!search) return true;
          const p = row.payload;
          return (
            [
              p.name,
              p.phone,
              p.email,
              p.city,
              p.comment,
              title(row),
              row.source.name,
              row.client?.name,
              row.product?.name,
            ].some((v) => v?.toLowerCase().includes(search)) ||
            (!!digits &&
              /^[+()0-9 .-]+$/.test(search) &&
              p.phone.replace(/\D/g, "").includes(digits))
          );
        },
        signal,
      );
      const result = await feed();
      if (signal.aborted) return;
      next.current = feed;
      setConfig(cfg);
      setRows(result.items);
      if (inquiry && result.items.length)
        setOpen(result.items[0].source.id + "/" + inquiry);

      setMore(result.more);
    }
    load()
      .catch(() => {
        if (!signal.aborted) {
          setConfig(undefined);
          setRows([]);

          setMore(false);
          setNotice("Не удалось открыть заявки. Проверьте права доступа.");
        }
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [source, refresh, status, search]);

  async function loadMore() {
    const feed = next.current;
    if (!feed || appending) return;
    setAppending(true);
    try {
      const result = await feed();
      if (next.current !== feed) return;
      setRows((old) => [...old, ...result.items]);
      setMore(result.more);
    } catch {
      if (next.current === feed)
        setNotice("Не удалось загрузить продолжение списка.");
    } finally {
      if (next.current === feed) setAppending(false);
    }
  }

  async function send(fields: object, row?: Row, task = false) {
    if (busy || loading) return;
    setBusy(true);
    setNotice("");
    try {
      const path = row
        ? "/" + row.source.id + "/" + row.id + (task ? "/task" : "")
        : "";
      const result = await api<{ warning?: string }>(endpoint + path, {
        method: !row || task ? "POST" : "PATCH",
        body: JSON.stringify(
          row
            ? {
                ...fields,
                previous: row.status,
                revision: row.revision,
              }
            : fields,
        ),
      });
      if (!row) {
        setCreating(false);
        setSource("manual");
        setQuery("");
        setSearch("");
        setStatus("");
      }
      setNotice(
        result.warning || (task ? "Задача создана" : "Заявка сохранена"),
      );
      setRefresh((n) => n + 1);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Не удалось сохранить заявку");
    } finally {
      setBusy(false);
    }
  }
  const sites = config?.sources.filter((s) => s.id.startsWith("site-")) || [];
  const selectedSource =
    source === "sites" && !sites.length ? "manual" : source;
  return (
    <div className={styles.inbox}>
      {focused && <a href="/requests">← Все заявки</a>}
      <div className={styles.bar}>
        <h1>Заявки</h1>
        <button
          disabled={busy || loading}
          onClick={() => {
            setNotice("");
            setRefresh((n) => n + 1);
          }}
        >
          Обновить
        </button>
        {config && (
          <button
            className={styles.primary}
            onClick={() => setCreating(!creating)}
          >
            {creating ? "Отмена" : "+ Новая заявка"}
          </button>
        )}
      </div>
      {notice && <p role="status">{notice}</p>}
      {creating && (
        <form
          className={styles.card}
          onSubmit={(e) => {
            e.preventDefault();
            void send(Object.fromEntries(new FormData(e.currentTarget)));
          }}
        >
          <input
            name="name"
            aria-label="Имя"
            placeholder="Имя"
            required
            maxLength={200}
          />
          <input
            name="phone"
            aria-label="Телефон"
            placeholder="Телефон"
            required
            maxLength={100}
          />
          <textarea
            name="comment"
            aria-label="Текст обращения"
            placeholder="Что нужно клиенту?"
            required
            maxLength={5000}
          />
          <button disabled={busy || loading} className={styles.primary}>
            Сохранить
          </button>
        </form>
      )}
      {config && (
        <div className={styles.bar}>
          <select
            aria-label="Источник"
            value={selectedSource}
            onChange={(e) => {
              setSource(e.target.value);
              setOpen("");
            }}
          >
            {sites.length > 0 && (
              <option value="sites">Все сайты ({sites.length})</option>
            )}
            <option value="">Все источники</option>
            {config.sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Статус"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">Все статусы</option>
            {Object.entries(states).map(([v, n]) => (
              <option key={v} value={v}>
                {n}
              </option>
            ))}
          </select>
          <input
            type="search"
            aria-label="Поиск по заявкам"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Имя, телефон, товар или текст"
            className={styles.search}
          />
          <small aria-live="polite">
            {loading ? "Идёт поиск…" : "Показано · " + rows.length}
          </small>
        </div>
      )}
      {loading ? (
        <p>Загружаем обращения…</p>
      ) : (
        <>
          {config && !rows.length && (
            <p>
              {more
                ? "Поиск в истории можно продолжить."
                : "По выбранным условиям заявок нет."}
            </p>
          )}
          {rows.map((row) => {
            const key = row.source.id + "/" + row.id;
            return (
              <article className={styles.card} key={key}>
                <button
                  className={styles.summary}
                  aria-expanded={open === key}
                  onClick={() => setOpen(open === key ? "" : key)}
                >
                  <span>
                    <strong>{title(row)}</strong>
                    <small>
                      {row.payload.name} · {row.payload.phone}
                    </small>
                  </span>
                  <span>
                    {row.source.name}
                    <small>
                      {new Date(row.created_at).toLocaleString("ru-RU")}
                    </small>
                  </span>
                  <span data-state={row.status}>{states[row.status]}</span>
                  <span>{open === key ? "−" : "+"}</span>
                </button>
                {open === key && (
                  <fieldset disabled={busy}>
                    <Details
                      row={row}
                      modules={config!.modules}
                      save={(data, task) => void send(data, row, task)}
                    />
                  </fieldset>
                )}
              </article>
            );
          })}
          {more && (
            <button disabled={appending || busy} onClick={loadMore}>
              {appending
                ? "Загружаем…"
                : search || status
                  ? "Продолжить поиск"
                  : "Загрузить ещё"}
            </button>
          )}
        </>
      )}
    </div>
  );
}
