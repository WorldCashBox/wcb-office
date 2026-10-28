"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { AgentToken, TelegramChannel } from "@/lib/notifications";

type Channels = { telegram: TelegramChannel };
type CreatedToken = AgentToken & { token: string };

const PRIORITY_LABEL: Record<string, string> = {
  low: "Все",
  normal: "Обычные и важные",
  high: "Только важные",
};

export function NotificationChannels() {
  const [channels, setChannels] = useState<Channels | null>(null);
  const [tokens, setTokens] = useState<AgentToken[]>([]);
  const [created, setCreated] = useState<CreatedToken | null>(null);
  const [name, setName] = useState("");
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState("");
  // Opened from the bot: /profile?tg=<code> asks to confirm which Telegram gets connected.
  const [claim, setClaim] = useState<{ code: string; display: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const c = await api<Channels>("/api/v1/notifications/channels");
      setChannels(c);
      if (c.telegram.available !== false) {
        setTokens(await api<AgentToken[]>("/api/v1/notifications/agent-tokens"));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить каналы");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("tg");
    if (!code) return;
    window.history.replaceState(null, "", window.location.pathname);
    api<{ display: string }>(`/api/v1/notifications/telegram/claim/${encodeURIComponent(code)}`)
      .then((r) => setClaim({ code, display: r.display }))
      .catch(() => setError("Ссылка из бота устарела. Нажмите /start в боте ещё раз."));
  }, []);

  // After the Telegram link is opened, wait for the bot to confirm it.
  useEffect(() => {
    if (!waiting) return;
    const id = window.setInterval(() => void load(), 3000);
    const stop = window.setTimeout(() => setWaiting(false), 5 * 60_000);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(stop);
    };
  }, [waiting, load]);

  useEffect(() => {
    if (channels?.telegram.linked) setWaiting(false);
  }, [channels]);

  async function run(fn: () => Promise<unknown>) {
    setError("");
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось выполнить действие");
    }
  }

  async function connect() {
    setError("");
    try {
      const link = await api<{ url: string }>("/api/v1/notifications/telegram/link", {
        method: "POST",
      });
      window.open(link.url, "_blank", "noopener,noreferrer");
      setWaiting(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось создать ссылку");
    }
  }

  async function confirmClaim() {
    if (!claim) return;
    const code = claim.code;
    setClaim(null);
    await run(() =>
      api(`/api/v1/notifications/telegram/claim/${encodeURIComponent(code)}`, { method: "POST" }),
    );
  }

  const putTelegram = (patch: Record<string, unknown>) =>
    run(() =>
      api("/api/v1/notifications/channels/telegram", {
        method: "PUT",
        body: JSON.stringify(patch),
      }),
    );

  if (!channels) return error ? <p className="error">{error}</p> : null;
  const tg = channels.telegram;

  return (
    <section className="profile__section" aria-labelledby="profile-channels-title">
      <div className="profile__panel">
        <div className="profile__panel-head">
          <h2 id="profile-channels-title" className="profile__panel-title">
            Куда присылать
          </h2>
        </div>

        {claim ? (
          <div className="notifset__token" role="alertdialog" aria-label="Подключение Telegram">
            <p>
              Подключить Telegram <strong>{claim.display}</strong> к вашему аккаунту? Уведомления
              будут приходить в этот чат.
            </p>
            <div className="profile__actions">
              <button type="button" className="btn btn-primary" onClick={() => void confirmClaim()}>
                Подключить
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setClaim(null)}>
                Отмена
              </button>
            </div>
          </div>
        ) : null}

        <div className="notifset">
          <h3 className="notifset__h">Telegram</h3>
          {tg.available === false ? (
            <p className="notifset__warn">Telegram пока не подключён на сервере.</p>
          ) : !tg.linked ? (
            <div className="notifset__item">
              <div className="notifset__row">
                Личные сообщения от бота
                <button type="button" className="btn btn-primary" onClick={() => void connect()}>
                  {waiting ? "Ждём подтверждения…" : "Подключить"}
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="notifset__item">
                <label className="notifset__row">
                  Присылать в Telegram
                  <input
                    type="checkbox"
                    role="switch"
                    className="switch"
                    checked={tg.enabled}
                    onChange={(e) => void putTelegram({ enabled: e.target.checked })}
                  />
                </label>
              </div>
              <div className="notifset__item">
                <label className="notifset__row">
                  Какие уведомления
                  <select
                    className="input"
                    value={tg.min_priority}
                    onChange={(e) => void putTelegram({ min_priority: e.target.value })}
                  >
                    {Object.entries(PRIORITY_LABEL).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="notifset__item">
                <div className="notifset__row">
                  Аккаунт подключён
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() =>
                      void run(() =>
                        api("/api/v1/notifications/channels/telegram", { method: "DELETE" }),
                      )
                    }
                  >
                    Отключить
                  </button>
                </div>
              </div>
            </>
          )}

          {tg.available === false ? null : (
            <>
              <h3 className="notifset__h">Агенты</h3>
              {tokens.map((t) => (
                <div key={t.id} className="notifset__item">
                  <div className="notifset__row">
                    <span>
                      {t.name}
                      <span className="notifset__hint">
                        {" · "}
                        {PRIORITY_LABEL[t.min_priority] ?? t.min_priority}
                        {t.last_seen_at ? "" : " · ещё не читал"}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() =>
                        void run(() =>
                          api(`/api/v1/notifications/agent-tokens/${t.id}`, { method: "DELETE" }),
                        )
                      }
                    >
                      Отозвать
                    </button>
                  </div>
                </div>
              ))}
              <div className="notifset__item">
                <form
                  className="notifset__row"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!name.trim()) return;
                    void run(async () => {
                      setCreated(
                        await api<CreatedToken>("/api/v1/notifications/agent-tokens", {
                          method: "POST",
                          body: JSON.stringify({ name: name.trim() }),
                        }),
                      );
                      setName("");
                    });
                  }}
                >
                  <input
                    className="input"
                    placeholder="Название агента"
                    value={name}
                    maxLength={100}
                    onChange={(e) => setName(e.target.value)}
                  />
                  <button type="submit" className="btn" disabled={!name.trim()}>
                    Создать токен
                  </button>
                </form>
              </div>
              {created ? (
                <div className="notifset__token" role="status">
                  <p>Токен показан один раз. Сохраните его сейчас:</p>
                  <code>{created.token}</code>
                  <p>
                    Читать поток:{" "}
                    <code>
                      GET {typeof window === "undefined" ? "" : window.location.origin}
                      /api/v1/notifications/agent/inbox?after=0
                    </code>{" "}
                    с заголовком <code>Authorization: Bearer …</code>. В ответе <code>next_after</code>{" "}
                    передавайте как <code>after</code> в следующем запросе.
                  </p>
                </div>
              ) : null}
            </>
          )}
        </div>

        {error ? (
          <div className="profile__actions">
            <p className="error" role="alert">
              {error}
            </p>
          </div>
        ) : null}
      </div>
    </section>
  );
}
