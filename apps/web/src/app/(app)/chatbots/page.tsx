"use client";

import { useEffect, useState } from "react";
import PolicyEditor from "./PolicyEditor";
import { api } from "@/lib/api";
import styles from "../requests/inbox.module.css";
import css from "./bots.module.css";

const endpoint = "/api/v1/chatbots";
type Site = { key: string; name: string };
type Profile = {
  version: number;
  name: string;
  welcome: string;
  history_enabled: boolean;
};
type Dialog = {
  id: string;
  latest: string;
  name: string | null;
  turns: { message: string; answer: string; time: string }[];
  requests: { id: string; status: string }[];
};
type Page = { items: Dialog[]; more: boolean };
const statuses: Record<string, string> = {
  new: "Новая",
  working: "В работе",
  done: "Обработана",
  spam: "Спам",
};

export default function Bots() {
  const [sites, setSites] = useState<Site[]>();
  const [selected, select] = useState("");
  const [filter, filterBy] = useState("");
  const [error, fail] = useState(false);
  useEffect(() => {
    const query = new URLSearchParams(location.search);
    api<Site[]>(endpoint)
      .then((rows) => {
        const key = query.get("site");
        const site = rows.find((s) => s.key === key);
        if (key && !site) {
          fail(true);
          return;
        }
        select(site?.key || rows[0]?.key || "");
        filterBy(query.get("conversation") || "");
        setSites(rows);
      })
      .catch(() => fail(true));
  }, []);
  return (
    <div className={styles.inbox}>
      <header className={styles.bar}>
        <h1>Чат-боты</h1>
        {sites?.length ? (
          <select
            aria-label="Сайт"
            value={selected}
            onChange={(e) => {
              select(e.target.value);
              filterBy("");
              window.history.replaceState(
                null,
                "",
                "/chatbots?site=" + e.target.value,
              );
            }}
          >
            {sites.map((s) => (
              <option key={s.key} value={s.key}>
                {s.name}
              </option>
            ))}
          </select>
        ) : null}
      </header>
      {error ? (
        "Сайт недоступен. Проверьте права администратора."
      ) : !sites ? (
        "Загрузка…"
      ) : !selected ? (
        "Нет активных сайтов"
      ) : (
        <Bot key={selected} site={selected} filter={filter} />
      )}
    </div>
  );
}

function Bot({ site, filter }: { site: string; filter: string }) {
  const url = endpoint + "/" + site;
  const [editing, edit] = useState(false);
  const [form, set] = useState<Profile>();
  const [saving, busy] = useState(false);
  const [notice, tell] = useState("");
  const [page, show] = useState<Page>();
  const [offset, move] = useState(0);
  const [failed, fail] = useState(false);
  useEffect(() => {
    api<Profile>(url)
      .then(set)
      .catch(() => tell("Не удалось открыть настройки"));
  }, [url]);
  useEffect(() => {
    const c = new AbortController();
    show(undefined);
    fail(false);
    api<Page>(
      url +
        "/conversations?offset=" +
        offset +
        (filter ? "&conversation=" + encodeURIComponent(filter) : ""),
      { signal: c.signal },
    )
      .then((data) => {
        if (!c.signal.aborted) show(data);
      })
      .catch(() => {
        if (!c.signal.aborted) fail(true);
      });
    return () => c.abort();
  }, [url, offset, filter]);
  return (
    <>
      <nav className={styles.bar}>
        <button
          aria-pressed={!editing}
          className={!editing ? styles.primary : undefined}
          onClick={() => edit(false)}
        >
          Диалоги и профиль
        </button>
        <button
          aria-pressed={editing}
          className={editing ? styles.primary : undefined}
          onClick={() => edit(true)}
        >
          База знаний и ответы
        </button>
      </nav>
      <div hidden={!editing}>
        <PolicyEditor site={site} url={url} />
      </div>
      <div hidden={editing}>
        <div className={css.layout}>
          <section>
            <div className={styles.bar}>
              <h2>Диалоги</h2>
              {filter && (
                <a href={"/chatbots?site=" + site}>Все диалоги сайта</a>
              )}
            </div>
            {failed
              ? "Не удалось загрузить переписку"
              : !page
                ? "Загрузка…"
                : !page.items.length
                  ? "Нет сохранённых сообщений"
                  : page.items.map((d) => (
                      <details key={d.id} open={!!filter} className={css.card}>
                        <summary>
                          <b>{d.name || "Посетитель"}</b> ·{" "}
                          {new Date(d.latest).toLocaleString("ru-RU")}
                          <div>{d.turns[0]?.message}</div>
                        </summary>
                        {d.turns.map((t, i) => (
                          <div key={i}>
                            <small>
                              {new Date(t.time).toLocaleString("ru-RU")}
                            </small>
                            <p>{t.message}</p>
                            <p className={css.answer}>
                              <b>Бот</b>
                              <br />
                              {t.answer}
                            </p>
                          </div>
                        ))}
                        {d.requests.map((r) => (
                          <a key={r.id} href={"/requests?inquiry=" + r.id}>
                            Заявка · {statuses[r.status]} →{" "}
                          </a>
                        ))}
                      </details>
                    ))}
            <div className={styles.bar}>
              {offset > 0 && (
                <button onClick={() => move(offset - 20)}>Назад</button>
              )}
              {page?.more && (
                <button onClick={() => move(offset + 20)}>Далее</button>
              )}
            </div>
          </section>
          <aside>
            <h2>Настройки сайта</h2>
            {form && (
              <form
                className={css.card}
                onChange={() => tell("")}
                onSubmit={async (e) => {
                  e.preventDefault();
                  busy(true);
                  try {
                    set(
                      await api<Profile>(url, {
                        method: "PUT",
                        body: JSON.stringify(form),
                      }),
                    );
                    tell("Сохранено");
                  } catch {
                    tell(
                      "Не удалось сохранить. Обновите страницу и проверьте настройки.",
                    );
                  } finally {
                    busy(false);
                  }
                }}
              >
                {!form.version && <p>Пока используются настройки виджета.</p>}
                <label>
                  Имя
                  <input
                    required
                    disabled={saving}
                    maxLength={80}
                    value={form.name}
                    onChange={(e) => set({ ...form, name: e.target.value })}
                  />
                </label>
                <label>
                  Приветствие
                  <textarea
                    required
                    disabled={saving}
                    rows={5}
                    maxLength={1000}
                    value={form.welcome}
                    onChange={(e) => set({ ...form, welcome: e.target.value })}
                  />
                </label>
                <label>
                  <input
                    type="checkbox"
                    disabled={saving}
                    checked={form.history_enabled}
                    onChange={(e) =>
                      set({ ...form, history_enabled: e.target.checked })
                    }
                  />{" "}
                  Записывать диалоги
                </label>
                <p>При отключении прежние сообщения сохранятся.</p>
                <button className={styles.primary} disabled={saving}>
                  Сохранить
                </button>
              </form>
            )}
            <p role="status">{notice}</p>
          </aside>
        </div>
      </div>
    </>
  );
}
