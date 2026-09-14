"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { Shell } from "@/components/Shell";
import { api, User } from "@/lib/api";

type BegetServer = {
  id: string;
  name: string;
  status: string;
  ip: string;
  price_month: number | null;
  configuration: string;
};

type BegetBlock = {
  provider: string;
  fetched_at: string | null;
  error: string;
  balance: number | null;
  plan: string;
  rate_month: number | null;
  hosting_month: number | null;
  vps_month: number;
  cloud_month: number;
  monthly_total: number;
  runway_days: number | null;
  servers: BegetServer[];
  cloud_services?: { id: string; name: string; status: string; type: string; price_month: number | null }[];
  count: number;
  partial_errors: string[];
};

type RegDomain = {
  domain: string;
  state: string;
  expiration_date: string;
  days_left: number | null;
  expiring_soon: boolean;
  service_id: unknown;
};

type RegruBlock = {
  provider: string;
  fetched_at: string | null;
  error: string;
  balance: number | null;
  currency: string;
  unpaid_count: number;
  unpaid_total: number;
  domains: RegDomain[];
  count: number;
  nearest_expiry_days: number | null;
  nearest_expiry_domain: string | null;
  partial_errors: string[];
};

type CursorBlock = {
  month_rub: number;
  note: string;
  updated_at: string | null;
};

type FinanceOverview = {
  beget: BegetBlock;
  regru: RegruBlock;
  cursor: CursorBlock;
  totals: {
    monthly_known: number;
    beget_month: number;
    cursor_month: number;
    beget_balance: number | null;
    regru_balance: number | null;
    regru_unpaid_total: number;
  };
};

type MonthRow = {
  month: string;
  as_of: string;
  beget_month: number;
  cursor_month: number;
  total_month: number;
  beget_balance: number | null;
  regru_balance: number | null;
  regru_unpaid: number;
  days_sampled: number;
  error: string;
};

type ViewMode = "now" | "months";

function formatMoney(value: number | null | undefined, currency = "₽"): string {
  if (value == null || Number.isNaN(Number(value))) return "—";
  const n = Number(value);
  const formatted = new Intl.NumberFormat("ru-RU", {
    maximumFractionDigits: n % 1 === 0 ? 0 : 2,
  }).format(n);
  return `${formatted} ${currency}`;
}

function formatWhen(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatRunway(days: number | null | undefined): string {
  if (days == null || Number.isNaN(days)) return "—";
  if (days < 1) return "< 1 дня";
  if (days < 30) return `~${Math.round(days)} дн.`;
  const months = days / 30;
  if (months < 12) return `~${months.toFixed(1)} мес.`;
  return `~${(months / 12).toFixed(1)} г.`;
}

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  if (!y || !m) return ym;
  const d = new Date(Date.UTC(y, m - 1, 1));
  const label = d.toLocaleDateString("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function currentMonthKey(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

function latestFetched(overview: FinanceOverview | null): string | null {
  if (!overview) return null;
  const stamps = [overview.beget.fetched_at, overview.regru.fetched_at].filter(Boolean) as string[];
  if (!stamps.length) return null;
  return stamps.sort().at(-1) ?? null;
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

function LiveProviders({
  data,
  cursorRub,
  cursorNote,
  saving,
  onCursorRub,
  onCursorNote,
  onSaveCursor,
}: {
  data: FinanceOverview;
  cursorRub: string;
  cursorNote: string;
  saving: boolean;
  onCursorRub: (v: string) => void;
  onCursorNote: (v: string) => void;
  onSaveCursor: (e: FormEvent) => void;
}) {
  const beget = data.beget;
  const regru = data.regru;

  return (
    <>
      <section className="fin-section">
        <header className="fin-section__head">
          <h2 className="fin-section__title">Beget</h2>
          {beget.error ? <span className="fin-badge fin-badge--danger">ошибка</span> : null}
        </header>
        {beget.error ? <p className="error">{beget.error}</p> : null}
        <div className="fin-kpis">
          <div>
            <span className="fin-kpis__label">Баланс</span>
            <strong>{formatMoney(beget.balance)}</strong>
          </div>
          <div>
            <span className="fin-kpis__label">Итого / мес</span>
            <strong>{formatMoney(beget.monthly_total)}</strong>
          </div>
          <div>
            <span className="fin-kpis__label">VPS / мес</span>
            <strong>{formatMoney(beget.vps_month)}</strong>
          </div>
          <div>
            <span className="fin-kpis__label">Cloud DB / мес</span>
            <strong>{formatMoney(beget.cloud_month)}</strong>
          </div>
          <div>
            <span className="fin-kpis__label">Хостинг + IP / мес</span>
            <strong>{formatMoney(beget.hosting_month)}</strong>
          </div>
          <div>
            <span className="fin-kpis__label">Хватит на</span>
            <strong>{formatRunway(beget.runway_days)}</strong>
          </div>
        </div>
        {beget.plan ? <p className="muted fin-plan">Тариф: {beget.plan}</p> : null}
        {(beget.cloud_services?.length || 0) > 0 ? (
          <div className="fin-table-wrap">
            <table className="fin-table">
              <thead>
                <tr>
                  <th>Облако</th>
                  <th>Тип</th>
                  <th>Статус</th>
                  <th>₽/мес</th>
                </tr>
              </thead>
              <tbody>
                {beget.cloud_services!.map((c) => (
                  <tr key={c.id || c.name}>
                    <td className="fin-table__primary">{c.name}</td>
                    <td>{c.type || "—"}</td>
                    <td>{c.status || "—"}</td>
                    <td className="fin-table__num">{formatMoney(c.price_month)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {beget.servers.length > 0 ? (
          <div className="fin-table-wrap">
            <table className="fin-table">
              <thead>
                <tr>
                  <th>Сервер</th>
                  <th>Статус</th>
                  <th>IP</th>
                  <th>₽/мес</th>
                </tr>
              </thead>
              <tbody>
                {beget.servers.map((s) => (
                  <tr key={s.id || s.name}>
                    <td>
                      <div className="fin-table__primary">{s.name}</div>
                      {s.configuration ? <div className="fin-table__sub">{s.configuration}</div> : null}
                    </td>
                    <td>{s.status || "—"}</td>
                    <td className="fin-table__mono">{s.ip || "—"}</td>
                    <td className="fin-table__num">{formatMoney(s.price_month)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">Нет данных по VPS. Нажмите «Обновить».</p>
        )}
      </section>

      <section className="fin-section">
        <header className="fin-section__head">
          <h2 className="fin-section__title">Reg.ru</h2>
          {regru.error ? <span className="fin-badge fin-badge--danger">ошибка</span> : null}
        </header>
        {regru.error ? <p className="error">{regru.error}</p> : null}
        <div className="fin-kpis">
          <div>
            <span className="fin-kpis__label">Баланс</span>
            <strong>{formatMoney(regru.balance)}</strong>
          </div>
          <div>
            <span className="fin-kpis__label">Неоплачено</span>
            <strong className={regru.unpaid_total > 0 ? "is-warn" : undefined}>
              {formatMoney(regru.unpaid_total)}
            </strong>
          </div>
          <div>
            <span className="fin-kpis__label">Счетов</span>
            <strong>{regru.unpaid_count}</strong>
          </div>
          <div>
            <span className="fin-kpis__label">Ближайший expiry</span>
            <strong>
              {regru.nearest_expiry_domain
                ? `${regru.nearest_expiry_domain} · ${regru.nearest_expiry_days ?? "—"} дн.`
                : "—"}
            </strong>
          </div>
        </div>
        {regru.domains.length > 0 ? (
          <div className="fin-table-wrap">
            <table className="fin-table">
              <thead>
                <tr>
                  <th>Домен</th>
                  <th>Статус</th>
                  <th>До</th>
                  <th>Дней</th>
                </tr>
              </thead>
              <tbody>
                {regru.domains.map((d) => (
                  <tr key={d.domain} className={d.expiring_soon ? "is-warn-row" : undefined}>
                    <td className="fin-table__primary">{d.domain}</td>
                    <td>{d.state || "—"}</td>
                    <td className="fin-table__mono">{d.expiration_date || "—"}</td>
                    <td className="fin-table__num">{d.days_left != null ? d.days_left : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">Нет доменов в снимке. Нажмите «Обновить».</p>
        )}
      </section>

      <section className="fin-section">
        <header className="fin-section__head">
          <h2 className="fin-section__title">Cursor</h2>
        </header>
        <p className="muted fin-lead">API Cursor нет — укажите, сколько тратите в месяц вручную.</p>
        <form className="fin-cursor" onSubmit={onSaveCursor}>
          <label className="fin-cursor__field">
            <span>₽ / месяц</span>
            <input
              className="input"
              type="number"
              min={0}
              step="0.01"
              value={cursorRub}
              onChange={(e) => onCursorRub(e.target.value)}
              required
            />
          </label>
          <label className="fin-cursor__field fin-cursor__field--grow">
            <span>Заметка</span>
            <input
              className="input"
              type="text"
              value={cursorNote}
              onChange={(e) => onCursorNote(e.target.value)}
              placeholder="например, Pro × 2"
            />
          </label>
          <button className="btn btn-primary" type="submit" disabled={saving}>
            {saving ? "Сохраняю…" : "Сохранить"}
          </button>
        </form>
        {data.cursor.updated_at ? (
          <p className="muted fin-cursor__updated">Сохранено: {formatWhen(data.cursor.updated_at)}</p>
        ) : null}
      </section>
    </>
  );
}

export default function FinancePage() {
  const [me, setMe] = useState<User | null>(null);
  const [data, setData] = useState<FinanceOverview | null>(null);
  const [months, setMonths] = useState<MonthRow[]>([]);
  const [view, setView] = useState<ViewMode>("now");
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [cursorRub, setCursorRub] = useState("");
  const [cursorNote, setCursorNote] = useState("");

  const thisMonth = useMemo(() => currentMonthKey(), []);

  const applyOverview = useCallback((overview: FinanceOverview) => {
    setData(overview);
    setCursorRub(String(overview.cursor.month_rub ?? 0));
    setCursorNote(overview.cursor.note || "");
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const user = await api<User>("/api/v1/auth/me");
      setMe(user);
      if (user.role !== "admin") {
        setData(null);
        setMonths([]);
        return;
      }
      const [overview, monthsRes] = await Promise.all([
        api<FinanceOverview>("/api/v1/finance/overview"),
        api<{ months: MonthRow[] }>("/api/v1/finance/months"),
      ]);
      applyOverview(overview);
      setMonths(monthsRes.months || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка загрузки");
    } finally {
      setLoading(false);
    }
  }, [applyOverview]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onRefresh() {
    setRefreshing(true);
    setError("");
    try {
      const res = await api<{
        ok: boolean;
        overview: FinanceOverview;
        months?: MonthRow[];
        providers: Record<string, { ok: boolean; error: string }>;
      }>("/api/v1/finance/refresh", { method: "POST" });
      applyOverview(res.overview);
      if (res.months) setMonths(res.months);
      else {
        const monthsRes = await api<{ months: MonthRow[] }>("/api/v1/finance/months");
        setMonths(monthsRes.months || []);
      }
      if (!res.ok) {
        const bits = Object.entries(res.providers || {})
          .filter(([, v]) => !v.ok)
          .map(([k, v]) => `${k}: ${v.error || "ошибка"}`);
        setError(bits.join(" · ") || "Часть провайдеров не обновилась");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось обновить");
    } finally {
      setRefreshing(false);
    }
  }

  async function onSaveCursor(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const month_rub = Number(String(cursorRub).replace(",", "."));
      if (Number.isNaN(month_rub) || month_rub < 0) {
        throw new Error("Укажите корректную сумму Cursor");
      }
      const res = await api<{ cursor: CursorBlock }>("/api/v1/finance/cursor", {
        method: "PUT",
        body: JSON.stringify({ month_rub, note: cursorNote }),
      });
      const cursor = res.cursor;
      setData((prev) =>
        prev
          ? {
              ...prev,
              cursor,
              totals: {
                ...prev.totals,
                cursor_month: cursor.month_rub,
                monthly_known: roundMoney((prev.totals.beget_month || 0) + cursor.month_rub),
              },
            }
          : prev,
      );
      const monthsRes = await api<{ months: MonthRow[] }>("/api/v1/finance/months");
      setMonths(monthsRes.months || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить");
    } finally {
      setSaving(false);
    }
  }

  function switchView(next: ViewMode) {
    setView(next);
    if (next === "now") setSelectedMonth(null);
  }

  const selected = selectedMonth ? months.find((m) => m.month === selectedMonth) : null;
  const selectedIsLive = selectedMonth === thisMonth;

  if (me && me.role !== "admin") {
    return (
      <Shell userName={me.name} userModules={me.modules} userRole={me.role}>
        <div className="fin">
          <div className="people-denied" role="status">
            <p className="people-denied__title">Только для администраторов</p>
            <p className="people-denied__text">Финансы доступны роли «Админ».</p>
          </div>
        </div>
      </Shell>
    );
  }

  const beget = data?.beget;
  const totals = data?.totals;

  return (
    <Shell userName={me?.name} userModules={me?.modules} userRole={me?.role}>
      <div className="fin">
        <div className="fin__toolbar">
          <div className="people-segs" role="tablist" aria-label="Режим финансов">
            <button
              type="button"
              role="tab"
              aria-selected={view === "now"}
              className={`people-seg${view === "now" ? " is-active" : ""}`}
              onClick={() => switchView("now")}
            >
              Сейчас
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === "months"}
              className={`people-seg${view === "months" ? " is-active" : ""}`}
              onClick={() => switchView("months")}
            >
              По месяцам
              {months.length ? <span className="people-seg__n">{months.length}</span> : null}
            </button>
          </div>
          <div className="fin__toolbar-right">
            {view === "now" ? (
              <p className="fin__meta muted">Обновлено: {formatWhen(latestFetched(data))}</p>
            ) : null}
            {view === "now" ? (
              <button
                className="btn btn-primary"
                type="button"
                onClick={() => void onRefresh()}
                disabled={loading || refreshing}
              >
                {refreshing ? "Обновляю…" : "Обновить"}
              </button>
            ) : null}
          </div>
        </div>

        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}

        {loading ? <p className="muted">Загрузка…</p> : null}

        {!loading && data && view === "now" ? (
          <>
            <section className="fin-summary" aria-label="Сводка">
              <div className="fin-stat">
                <span className="fin-stat__label">Месячный расход</span>
                <strong className="fin-stat__value">{formatMoney(totals?.monthly_known)}</strong>
                <span className="fin-stat__hint">Beget + Cursor</span>
              </div>
              <div className="fin-stat">
                <span className="fin-stat__label">Баланс Beget</span>
                <strong className="fin-stat__value">{formatMoney(totals?.beget_balance)}</strong>
                <span className="fin-stat__hint">хватит {formatRunway(beget?.runway_days)}</span>
              </div>
              <div className="fin-stat">
                <span className="fin-stat__label">Баланс Reg.ru</span>
                <strong className="fin-stat__value">{formatMoney(totals?.regru_balance)}</strong>
                <span
                  className={`fin-stat__hint${(totals?.regru_unpaid_total || 0) > 0 ? " is-warn" : ""}`}
                >
                  {(totals?.regru_unpaid_total || 0) > 0
                    ? `неоплачено ${formatMoney(totals?.regru_unpaid_total)}`
                    : "счетов нет"}
                </span>
              </div>
            </section>

            <LiveProviders
              data={data}
              cursorRub={cursorRub}
              cursorNote={cursorNote}
              saving={saving}
              onCursorRub={setCursorRub}
              onCursorNote={setCursorNote}
              onSaveCursor={(e) => void onSaveCursor(e)}
            />
          </>
        ) : null}

        {!loading && data && view === "months" && !selected ? (
          <section className="fin-section fin-months-panel">
            <header className="fin-section__head">
              <h2 className="fin-section__title">История</h2>
            </header>
            <p className="muted fin-lead">Одна строка — месяц. Откройте месяц, чтобы посмотреть детали.</p>
            {months.length === 0 ? (
              <p className="muted">
                Пока нет данных — переключитесь на «Сейчас» и нажмите «Обновить», либо дождитесь ночного
                сбора.
              </p>
            ) : (
              <div className="fin-table-wrap fin-months">
                <table className="fin-table fin-table--months">
                  <thead>
                    <tr>
                      <th>Месяц</th>
                      <th>Итого</th>
                      <th>Beget</th>
                      <th>Cursor</th>
                      <th>Балансы</th>
                    </tr>
                  </thead>
                  <tbody>
                    {months.map((row) => (
                      <tr key={row.month}>
                        <td>
                          <button
                            type="button"
                            className="fin-month-link"
                            onClick={() => setSelectedMonth(row.month)}
                          >
                            <span className="fin-table__primary">{formatMonthLabel(row.month)}</span>
                            <span className="fin-table__sub">
                              на {row.as_of}
                              {row.month === thisMonth ? " · сейчас" : ""}
                              {row.days_sampled > 1 ? ` · ${row.days_sampled} дн.` : ""}
                            </span>
                          </button>
                        </td>
                        <td className="fin-table__num">
                          <strong>{formatMoney(row.total_month)}</strong>
                        </td>
                        <td className="fin-table__num">{formatMoney(row.beget_month)}</td>
                        <td className="fin-table__num">{formatMoney(row.cursor_month)}</td>
                        <td>
                          <div className="fin-balances">
                            <span>Beget {formatMoney(row.beget_balance)}</span>
                            <span>Reg.ru {formatMoney(row.regru_balance)}</span>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ) : null}

        {!loading && data && view === "months" && selected ? (
          <>
            <div className="fin-month-bar">
              <button type="button" className="btn" onClick={() => setSelectedMonth(null)}>
                ← К списку
              </button>
              <div className="fin-month-bar__title">
                <h2 className="fin-section__title">{formatMonthLabel(selected.month)}</h2>
                <p className="muted fin-lead">
                  Снимок на {selected.as_of}
                  {selectedIsLive ? " · живые данные ниже" : " · только агрегаты за месяц"}
                </p>
              </div>
            </div>

            <section className="fin-summary" aria-label="Сводка месяца">
              <div className="fin-stat">
                <span className="fin-stat__label">Итого</span>
                <strong className="fin-stat__value">{formatMoney(selected.total_month)}</strong>
                <span className="fin-stat__hint">Beget + Cursor</span>
              </div>
              <div className="fin-stat">
                <span className="fin-stat__label">Beget / мес</span>
                <strong className="fin-stat__value">{formatMoney(selected.beget_month)}</strong>
                <span className="fin-stat__hint">баланс {formatMoney(selected.beget_balance)}</span>
              </div>
              <div className="fin-stat">
                <span className="fin-stat__label">Cursor / мес</span>
                <strong className="fin-stat__value">{formatMoney(selected.cursor_month)}</strong>
                <span className="fin-stat__hint">
                  Reg.ru {formatMoney(selected.regru_balance)}
                  {selected.regru_unpaid > 0
                    ? ` · неоплачено ${formatMoney(selected.regru_unpaid)}`
                    : ""}
                </span>
              </div>
            </section>

            {!selectedIsLive ? (
              <p className="muted fin-archive-note">
                За прошлые месяцы нет разбивки по серверам и доменам — только итоги из дневного лога (
                {selected.days_sampled}{" "}
                {selected.days_sampled === 1 ? "день" : selected.days_sampled < 5 ? "дня" : "дней"}).
              </p>
            ) : (
              <LiveProviders
                data={data}
                cursorRub={cursorRub}
                cursorNote={cursorNote}
                saving={saving}
                onCursorRub={setCursorRub}
                onCursorNote={setCursorNote}
                onSaveCursor={(e) => void onSaveCursor(e)}
              />
            )}
          </>
        ) : null}
      </div>
    </Shell>
  );
}
