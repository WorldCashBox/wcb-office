"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { api, User } from "@/lib/api";

type Settings = {
  enabled: boolean;
  dry_run: boolean;
  poll_interval_sec: number;
  daily_limit: number;
  app_url: string;
  cities: string[];
  bitrix_assignee_id: number;
  deal_category_id: number;
  notify_user_emails: string[];
  session_alert_emails: string[];
  create_deal_if_missing: boolean;
};

type Status = {
  ok: boolean;
  session_ok: boolean;
  enabled: boolean;
  dry_run: boolean;
  last_poll_at: string | null;
  last_claim_at: string | null;
  message: string | null;
  last_error: string | null;
  claims_today: number | null;
  updated_at: string | null;
};

type EventRow = {
  id: string;
  external_id: string;
  city: string;
  title: string;
  company: string;
  status: string;
  dry_run: boolean;
  deal_id: string | null;
  deal_url: string | null;
  created_at: string | null;
};

const STATUS_LABEL: Record<string, string> = {
  claimed: "Взята",
  dry_run: "Dry-run",
  matched: "Совпадение",
  skipped: "Пропуск",
  error: "Ошибка",
  session_lost: "Нет сессии",
};

function linesToList(text: string): string[] {
  return text
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function listToLines(list: string[]): string {
  return list.join("\n");
}

function fmtWhen(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("ru-RU");
  } catch {
    return iso;
  }
}

export default function PartnerLeadsPage() {
  const [me, setMe] = useState<User | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [citiesText, setCitiesText] = useState("");
  const [notifyText, setNotifyText] = useState("");
  const [alertText, setAlertText] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError("");
    const user = await api<User>("/api/v1/auth/me");
    setMe(user);
    if (user.role !== "admin" && user.role !== "manager") {
      setLoading(false);
      return;
    }
    const [s, st, ev] = await Promise.all([
      api<Settings>("/api/v1/partner-leads/settings"),
      api<Status>("/api/v1/partner-leads/status"),
      api<EventRow[]>("/api/v1/partner-leads/events?limit=40"),
    ]);
    setSettings(s);
    setCitiesText(listToLines(s.cities));
    setNotifyText(listToLines(s.notify_user_emails));
    setAlertText(listToLines(s.session_alert_emails));
    setStatus(st);
    setEvents(ev);
    setLoading(false);
  }, []);

  useEffect(() => {
    load().catch((e: Error) => {
      setError(e.message || "Ошибка загрузки");
      setLoading(false);
    });
  }, [load]);

  async function onSave(e: FormEvent) {
    e.preventDefault();
    if (!settings || me?.role !== "admin") return;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const saved = await api<Settings>("/api/v1/partner-leads/settings", {
        method: "PUT",
        body: JSON.stringify({
          ...settings,
          cities: linesToList(citiesText),
          notify_user_emails: linesToList(notifyText),
          session_alert_emails: linesToList(alertText),
        }),
      });
      setSettings(saved);
      setCitiesText(listToLines(saved.cities));
      setNotifyText(listToLines(saved.notify_user_emails));
      setAlertText(listToLines(saved.session_alert_emails));
      setNotice("Сохранено. Бот подхватит на следующем цикле.");
      const st = await api<Status>("/api/v1/partner-leads/status");
      setStatus(st);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не сохранилось");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <Shell>
        <p className="muted">Загрузка…</p>
      </Shell>
    );
  }

  if (me && me.role !== "admin" && me.role !== "manager") {
    return (
      <Shell userName={me.name} userModules={me.modules} userRole={me.role}>
        <div className="people-denied">
          <h1 className="people-denied__title">Партнёрские заявки</h1>
          <p className="people-denied__text">Доступ только у админов и менеджеров.</p>
        </div>
      </Shell>
    );
  }

  return (
    <Shell userName={me?.name} userModules={me?.modules} userRole={me?.role}>
      <div className="pl-page">
        <header className="pl-head">
          <div>
            <h1 className="pl-title">Партнёрские заявки Bitrix</h1>
            <p className="pl-lead">
              Бот смотрит только общую ленту со слотом «Ещё можно взять» и кнопкой «Взять заявку».
              Список «В работе» не трогает. Лимит на день — как в партнёрке Bitrix.
            </p>
          </div>
          <div className="pl-head__actions">
            <button type="button" className="btn btn--ghost" onClick={() => load()} disabled={busy}>
              Обновить
            </button>
            {me?.role === "admin" ? (
              <button
                type="button"
                className="btn btn--ghost"
                disabled={busy}
                onClick={async () => {
                  if (!window.confirm("Очистить историю ложных/старых событий бота?")) return;
                  setBusy(true);
                  setError("");
                  try {
                    const res = await api<{ deleted: number }>("/api/v1/partner-leads/events", {
                      method: "DELETE",
                    });
                    setNotice(`История очищена (${res.deleted}).`);
                    await load();
                  } catch (err) {
                    setError(err instanceof Error ? err.message : "Не очистилось");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Очистить историю
              </button>
            ) : null}
          </div>
        </header>

        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="pl-notice" role="status">
            {notice}
          </p>
        ) : null}

        <section className="pl-status" aria-label="Статус бота">
          <h2 className="pl-h2">Статус бота</h2>
          <dl className="pl-status__grid">
            <div>
              <dt>Работает</dt>
              <dd>{status?.ok ? "да" : "нет / ещё не писал"}</dd>
            </div>
            <div>
              <dt>Сессия Bitrix</dt>
              <dd>{status?.session_ok ? "ок" : "нужен login"}</dd>
            </div>
            <div>
              <dt>Режим</dt>
              <dd>
                {settings?.enabled ? (settings.dry_run ? "dry-run" : "бой") : "выключен"}
              </dd>
            </div>
            <div>
              <dt>Последний опрос</dt>
              <dd>{fmtWhen(status?.last_poll_at)}</dd>
            </div>
            <div>
              <dt>Последнее взятие</dt>
              <dd>{fmtWhen(status?.last_claim_at)}</dd>
            </div>
            <div>
              <dt>Сегодня</dt>
              <dd>
                {status?.claims_today ?? 0}
                {settings?.daily_limit != null ? ` / ${settings.daily_limit}` : ""}
              </dd>
            </div>
          </dl>
          {status?.message ? <p className="pl-status__msg">{status.message}</p> : null}
          {status?.last_error ? <p className="error">{status.last_error}</p> : null}
          {!status?.session_ok ? (
            <p className="pl-status__msg">
              Чтобы бот заработал на сервере, один раз сохранить сессию Bitrix: на Hub в{" "}
              <code>/opt/wcb-office/bots/bitrix-partner-leads</code> выполнить{" "}
              <code>python login_save.py</code> (под аккаунтом с доступом к marketplace/app/1), затем{" "}
              <code>systemctl start wcb-bitrix-partner-claimer</code>.
            </p>
          ) : null}
        </section>

        {settings ? (
          <form className="pl-form" onSubmit={onSave}>
            <h2 className="pl-h2">Настройки</h2>
            <fieldset disabled={me?.role !== "admin" || busy} className="pl-fieldset">
              <label className="pl-check">
                <input
                  type="checkbox"
                  checked={settings.enabled}
                  onChange={(e) => setSettings({ ...settings, enabled: e.target.checked })}
                />
                Включить бота
              </label>
              <label className="pl-check">
                <input
                  type="checkbox"
                  checked={settings.dry_run}
                  onChange={(e) => setSettings({ ...settings, dry_run: e.target.checked })}
                />
                Dry-run (только лог, без клика «Взять»)
              </label>
              <label className="pl-check">
                <input
                  type="checkbox"
                  checked={settings.create_deal_if_missing}
                  onChange={(e) =>
                    setSettings({ ...settings, create_deal_if_missing: e.target.checked })
                  }
                />
                Создавать сделку в CRM, если приложение само не создало
              </label>

              <label className="pl-field">
                <span>Интервал опроса, сек</span>
                <input
                  type="number"
                  min={2}
                  max={120}
                  value={settings.poll_interval_sec}
                  onChange={(e) =>
                    setSettings({ ...settings, poll_interval_sec: Number(e.target.value) || 5 })
                  }
                />
              </label>

              <label className="pl-field">
                <span>Лимит взятий в сутки (как в Bitrix, обычно 1)</span>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={settings.daily_limit ?? 1}
                  onChange={(e) =>
                    setSettings({ ...settings, daily_limit: Number(e.target.value) || 0 })
                  }
                />
              </label>

              <label className="pl-field">
                <span>URL приложения</span>
                <input
                  type="url"
                  value={settings.app_url}
                  onChange={(e) => setSettings({ ...settings, app_url: e.target.value })}
                />
              </label>

              <div className="pl-row2">
                <label className="pl-field">
                  <span>Ответственный в Bitrix (ID)</span>
                  <input
                    type="number"
                    value={settings.bitrix_assignee_id}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        bitrix_assignee_id: Number(e.target.value) || 9,
                      })
                    }
                  />
                </label>
                <label className="pl-field">
                  <span>Воронка (CATEGORY_ID)</span>
                  <input
                    type="number"
                    value={settings.deal_category_id}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        deal_category_id: Number(e.target.value) || 0,
                      })
                    }
                  />
                </label>
              </div>

              <label className="pl-field">
                <span>Города (по одному в строке)</span>
                <textarea rows={12} value={citiesText} onChange={(e) => setCitiesText(e.target.value)} />
              </label>

              <label className="pl-field">
                <span>Уведомления в Office (email, по одному)</span>
                <textarea rows={3} value={notifyText} onChange={(e) => setNotifyText(e.target.value)} />
              </label>

              <label className="pl-field">
                <span>Алерт «пропала сессия» (email)</span>
                <textarea rows={2} value={alertText} onChange={(e) => setAlertText(e.target.value)} />
              </label>

              {me?.role === "admin" ? (
                <div className="pl-actions">
                  <button type="submit" className="btn" disabled={busy}>
                    {busy ? "Сохраняю…" : "Сохранить"}
                  </button>
                </div>
              ) : (
                <p className="muted">Редактировать может только админ.</p>
              )}
            </fieldset>
          </form>
        ) : null}

        <section className="pl-events" aria-label="История">
          <h2 className="pl-h2">История</h2>
          {!events.length ? (
            <p className="muted">Пока пусто — бот ещё ничего не писал.</p>
          ) : (
            <ul className="pl-events__list">
              {events.map((ev) => (
                <li key={ev.id} className="pl-event">
                  <div className="pl-event__top">
                    <span className={`pl-badge pl-badge--${ev.status}`}>
                      {STATUS_LABEL[ev.status] || ev.status}
                    </span>
                    <time dateTime={ev.created_at || undefined}>{fmtWhen(ev.created_at)}</time>
                  </div>
                  <p className="pl-event__title">{ev.title || ev.company || ev.external_id}</p>
                  <p className="pl-event__meta">
                    {[ev.city, ev.company].filter(Boolean).join(" · ") || "—"}
                    {ev.deal_url ? (
                      <>
                        {" · "}
                        <a href={ev.deal_url} target="_blank" rel="noreferrer">
                          сделка
                        </a>
                      </>
                    ) : null}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Shell>
  );
}
