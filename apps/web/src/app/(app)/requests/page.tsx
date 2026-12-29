"use client";

import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Suspense, useEffect, useRef, useState } from "react";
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
    pageSeconds?: number;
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
  const subject = p.productName || p.productSlug;
  const form = forms[p.formType || ""] || "Обращение";
  return [
    p.formType === "request" && (subject || p.serviceTopic) ? "" : form,
    subject,
    p.serviceTopic,
  ]
    .filter(Boolean)
    .join(" — ");
}

const pages: Record<string, string> = {
  "/": "Главная",
  "/services": "Услуги",
  "/catalog": "Каталог",
  "/create": "Конструктор сайта",
  "/services/ts-piot": "Подключение и настройка ТС ПИоТ",
  "/blog": "Блог",
  "/promotions": "Акции",
  "/about": "О компании",
  "/spisokuslug": "Услуги",
  "/contacts": "Контакты",
  "/offers": "Акции",
};

function Source({ row }: { row: Row }) {
  const { origin, name } = row.source;
  const path = row.payload.sourcePage;
  if (!path || !origin) return <span>{name}</span>;
  try {
    const base = new URL(origin);
    const url = new URL(path, base.origin);
    if (
      base.protocol === "https:" &&
      url.origin === base.origin &&
      !url.username &&
      !url.password
    ) {
      const label =
        pages[url.pathname.replace(/\/$/, "") || "/"] || url.pathname;
      return (
        <span>
          {name}{" "}
          <a href={url.href} target="_blank" rel="noreferrer">
            {label === title(row) ? "Открыть страницу" : label} ↗
          </a>
        </span>
      );
    }
  } catch {
    /* Unregistered or malformed page */
  }
  return <span>{name}</span>;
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

function ActionPanel({
  label,
  context,
  children,
  trigger,
  onOpen,
  error,
}: {
  label: string;
  context: string;
  children: React.ReactNode;
  trigger?: string;
  onOpen: () => void;
  error: string;
}) {
  const panel = useRef<HTMLDialogElement>(null);
  const [opened, setOpened] = useState(false);
  return (
    <>
      <button
        className={styles.action}
        aria-haspopup="dialog"
        onClick={() => {
          setOpened(true);
          onOpen();
          panel.current?.showModal();
        }}
      >
        {trigger || label} <span aria-hidden="true">→</span>
      </button>
      <dialog
        ref={panel}
        className={styles.panel}
        aria-label={label}
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        <div className={styles.sheet}>
          <header>
            <h2>{label}</h2>
            <button
              type="button"
              className={styles.icon}
              aria-label="Закрыть"
              onClick={() => panel.current?.close()}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                aria-hidden="true"
              >
                <path d="M5 5l14 14M5 19L19 5" />
              </svg>
            </button>
          </header>
          <p>{context}</p>
          {opened && children}
          {error && <p role="alert">{error}</p>}
        </div>
      </dialog>
    </>
  );
}

function Details({
  row,
  modules,
  save,
  panelError,
  clearPanelError,
}: {
  panelError: string;
  clearPanelError: () => void;
  row: Row;
  modules: string[];
  save: Save;
}) {
  const p = row.payload;
  const phone = p.phone.replace(/[^\d+]/g, "");
  const hasLinks = modules.includes("clients") || modules.includes("products");
  const panelProps = {
    context: [p.name, p.phone || p.email].filter(Boolean).join(", "),
    error: panelError,
    onOpen: clearPanelError,
  };
  const canTransfer =
    modules.includes("board") && ["new", "working"].includes(row.status);
  const chat =
    modules.includes("sites") &&
    row.source.id.startsWith("site-") &&
    p.conversationId;
  return (
    <>
      <header className={styles.grid}>
        <div>
          <time dateTime={row.created_at}>
            {new Date(row.created_at).toLocaleString("ru-RU", {
              dateStyle: "long",
              timeStyle: "short",
            })}
          </time>
          <h2>{title(row)}</h2>
          <Source row={row} />
        </div>
        <label>
          Статус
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
      </header>
      <div className={styles.grid}>
        <div>
          <small>
            {row.source.id === "site-digital" && p.sourcePage === "/create"
              ? "Пожелания клиента"
              : "Сообщение клиента"}
          </small>
          {p.comment?.trim() ? (
            <div className={styles.message}>
              {row.source.id === "site-digital"
                ? p.comment.split("\n").map((line, i) => {
                    const split = line.indexOf(" — ");
                    return (
                      <div key={i}>
                        {split > 0 && split < 30 ? (
                          <>
                            <b>{line.slice(0, split)}</b>
                            {line.slice(split)}
                          </>
                        ) : (
                          line || <br />
                        )}
                      </div>
                    );
                  })
                : p.comment}
            </div>
          ) : (
            <p>Без комментария</p>
          )}
        </div>
        <div className={styles.contact}>
          <strong>{p.name}</strong>
          {p.city && <small>{p.city}</small>}
          {phone ? <a href={"tel:" + phone}>{p.phone}</a> : p.phone}
          {p.email && (
            <a
              href={"mailto:" + encodeURIComponent(p.email).replace("%40", "@")}
            >
              {p.email}
            </a>
          )}
          {chat && (
            <Link
              href={
                "/chatbots?site=" +
                encodeURIComponent(row.source.id.slice(5)) +
                "&view=history&conversation=" +
                encodeURIComponent(chat)
              }
            >
              Открыть диалог
            </Link>
          )}
        </div>
      </div>
      {(p.pageSeconds != null || p.emailOk != null || p.crmOk != null) && (
        <div className={styles.delivery}>
          {p.pageSeconds != null && (
            <span data-failed={p.pageSeconds < 3}>
              {p.pageSeconds < 3 ? "Возможный спам. " : ""}До отправки формы —{" "}
              {p.pageSeconds} с
            </span>
          )}
          {p.emailOk != null && (
            <span data-failed={!p.emailOk}>
              {p.emailOk ? "Письмо отправлено" : "Письмо не отправлено"}
            </span>
          )}
          {p.crmOk != null && (
            <span data-failed={!p.crmOk}>
              {p.crmOk ? "Передано в СБИС" : "Не передано в СБИС"}
            </span>
          )}
        </div>
      )}
      {(hasLinks || row.task || canTransfer) && (
        <footer className={styles.actions}>
          {hasLinks && (
            <ActionPanel
              {...panelProps}
              trigger={[row.client?.name, row.product?.name]
                .filter(Boolean)
                .join(", ")}
              label={
                modules.includes("clients") && modules.includes("products")
                  ? "Клиент и товар"
                  : modules.includes("clients")
                    ? "Клиент"
                    : "Товар"
              }
            >
              <div className={styles.links}>
                {modules.includes("clients") && (
                  <Lookup kind="clients" current={row.client} save={save} />
                )}
                {modules.includes("products") && (
                  <Lookup kind="products" current={row.product} save={save} />
                )}
              </div>
            </ActionPanel>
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
            canTransfer && (
              <ActionPanel {...panelProps} label="Создать задачу">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    save(
                      Object.fromEntries(new FormData(e.currentTarget)),
                      true,
                    );
                  }}
                >
                  <label>
                    Название задачи
                    <input
                      name="title"
                      aria-label="Название задачи"
                      required
                      maxLength={200}
                      defaultValue={(title(row) + " — " + p.name).slice(0, 200)}
                    />
                  </label>
                  <label>
                    Отдел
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
                  </label>
                  <small>В задачу попадут контакты и текст обращения.</small>
                  <button className={styles.primary}>
                    Создать задачу и обработать заявку
                  </button>
                </form>
              </ActionPanel>
            )
          )}
        </footer>
      )}
    </>
  );
}

export default function RequestsPage() {
  return (
    <Suspense fallback={<p>Загружаем заявки…</p>}>
      <RouteInbox />
    </Suspense>
  );
}
function RouteInbox() {
  const params = useSearchParams();
  const site = params.get("site");
  const inquiry = params.get("inquiry");
  return <Inbox key={inquiry || "feed"} site={site} inquiry={inquiry} />;
}

function Inbox({
  site,
  inquiry,
}: {
  site: string | null;
  inquiry: string | null;
}) {
  const [config, setConfig] = useState<Config>();
  const [rows, setRows] = useState<Row[]>([]);

  const [more, setMore] = useState(false);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [appending, setAppending] = useState(false);
  const next = useRef<ReturnType<typeof requestFeed<Entry>> | null>(null);
  const [otherSource, setOtherSource] = useState(inquiry ? "" : "sites");
  const source = site ? "site-" + site : otherSource;
  function selectSource(key: string) {
    if (!key.startsWith("site-")) setOtherSource(key);
    window.history.replaceState(
      null,
      "",
      key.startsWith("site-")
        ? "/requests?site=" + encodeURIComponent(key.slice(5))
        : "/requests",
    );
    setOpen("");
  }
  const [status, setStatus] = useState("");
  const [compact, setCompact] = useState<boolean>();
  const [open, setOpen] = useState("");
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState("");
  const [panelError, setPanelError] = useState("");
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
      if (
        source.startsWith("site-") &&
        !cfg.sources.some((s) => s.id === source)
      )
        throw new Error();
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
  }, [source, refresh, status, search, inquiry]);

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
    const fromPanel =
      row && (task || "client_id" in fields || "product_id" in fields);
    if (fromPanel) setPanelError("");
    else setNotice("");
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
        selectSource("manual");
        setQuery("");
        setSearch("");
        setStatus("");
      }
      setNotice(
        result.warning || (task ? "Задача создана" : "Заявка сохранена"),
      );
      window.dispatchEvent(new Event("office:requests-changed"));
      setRefresh((n) => n + 1);
    } catch (e) {
      const message =
        e instanceof Error ? e.message : "Не удалось сохранить заявку";
      if (fromPanel && document.querySelector("dialog[open]"))
        setPanelError(message);
      else setNotice(message);
    } finally {
      setBusy(false);
    }
  }
  const sites = config?.sources.filter((s) => s.id.startsWith("site-")) || [];
  const list = compact ?? rows.length > 5;
  const selectedSource =
    source === "sites" && !sites.length ? "manual" : source;
  return (
    <div className={styles.inbox}>
      {inquiry && (
        <a
          href={
            site ? "/requests?site=" + encodeURIComponent(site) : "/requests"
          }
        >
          ← Все заявки
        </a>
      )}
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
      <div className={styles.bar}>
        {config && !inquiry && (
          <>
            <select
              aria-label="Источник"
              value={selectedSource}
              onChange={(e) => {
                selectSource(e.target.value);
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
            <div className={styles.search}>
              <input
                type="search"
                aria-label="Поиск по заявкам"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Имя, телефон, товар или текст"
              />
              <span
                aria-live="polite"
                title="Показано заявок"
                aria-label={"Показано заявок — " + rows.length}
              >
                {loading ? "…" : rows.length}
              </span>
            </div>
            <button
              className={styles.icon}
              title={list ? "Показать карточки" : "Компактный список"}
              aria-label={list ? "Показать карточки" : "Компактный список"}
              onClick={() => setCompact(!list)}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                aria-hidden="true"
              >
                {list ? (
                  <>
                    <rect x="3" y="3" width="18" height="7" rx="1.5" />
                    <rect x="3" y="14" width="18" height="7" rx="1.5" />
                  </>
                ) : (
                  <path d="M4 5h1m4 0h11M4 12h1m4 0h11M4 19h1m4 0h11" />
                )}
              </svg>
            </button>
          </>
        )}
        <button
          className={styles.icon}
          title="Обновить заявки"
          aria-label="Обновить заявки"
          disabled={busy || loading}
          onClick={() => {
            setNotice("");
            setRefresh((n) => n + 1);
          }}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M20 10a8 8 0 1 0-1 6M20 4v6h-6" />
          </svg>
        </button>
        {config && !inquiry && (
          <button
            className={styles.primary}
            onClick={() => setCreating(!creating)}
          >
            {creating ? "Отмена" : "+ Новая заявка"}
          </button>
        )}
      </div>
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
            const expanded = open === key;
            return (
              <article className={styles.card} key={key}>
                {list && (
                  <button
                    className={styles.summary}
                    aria-expanded={expanded}
                    onClick={() => setOpen(expanded ? "" : key)}
                  >
                    <span>
                      <strong>{title(row)}</strong>
                      <small>
                        {[
                          row.payload.name,
                          row.payload.phone || row.payload.email,
                        ]
                          .filter(Boolean)
                          .join(", ")}
                      </small>
                    </span>
                    <span>
                      {row.source.name}
                      <small>
                        {new Date(row.created_at).toLocaleString("ru-RU", {
                          dateStyle: "short",
                          timeStyle: "short",
                        })}
                      </small>
                    </span>
                    <span data-state={row.status}>{states[row.status]}</span>
                    <span aria-hidden="true">{expanded ? "−" : "+"}</span>
                  </button>
                )}
                {(!list || expanded) && (
                  <fieldset disabled={busy}>
                    <Details
                      row={row}
                      panelError={panelError}
                      clearPanelError={() => setPanelError("")}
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
