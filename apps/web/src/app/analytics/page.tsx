"use client";

import { useCallback, useEffect, useState, type KeyboardEvent } from "react";
import { Shell } from "@/components/Shell";
import {
  api,
  getToken,
  User,
  YandexMetrikaDay,
  YandexOverview,
  YandexSiteAnalytics,
} from "@/lib/api";
import { rememberRecent } from "@/lib/recent";

const DAY_OPTIONS = [7, 14, 30] as const;

function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return value.toLocaleString("ru-RU");
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}

function formatChartDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const day = Number(match[3]);
    const date = new Date(year, month, day);
    return date.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
}

function formatUserError(raw: string): string {
  if (raw.includes("credentials.local.json") || raw.includes("OAuth token not found")) {
    return "Не настроен OAuth-токен Яндекса";
  }
  if (raw.includes("Host not found in Webmaster")) {
    return "Сайт не найден в Яндекс Вебмастере";
  }
  if (raw.includes("HOST_NOT_LOADED")) {
    return "Сайт ещё не подключён в Вебмастере";
  }
  if (raw.includes("HTTP 403")) {
    return "Нет доступа к API Яндекса — проверьте токен";
  }
  if (raw.includes("HTTP 404") && raw.toLowerCase().includes("webmaster")) {
    return "Данные Вебмастера недоступны для этого сайта";
  }
  const cleaned = raw.replace(/^Webmaster:\s*/i, "").replace(/^Metrika:\s*/i, "");
  if (cleaned.length > 100) return `${cleaned.slice(0, 97)}…`;
  return cleaned;
}

function problemCountLabel(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} проблема`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return `${count} проблемы`;
  return `${count} проблем`;
}

function severityTone(severity: string): "default" | "attention" {
  if (severity === "CRITICAL" || severity === "FATAL" || severity === "POSSIBLE_PROBLEM") {
    return "attention";
  }
  return "default";
}

function severityLabel(severity: string): string {
  const labels: Record<string, string> = {
    CRITICAL: "Критично",
    FATAL: "Критично",
    POSSIBLE_PROBLEM: "Возможная проблема",
    RECOMMENDATION: "Рекомендация",
  };
  return labels[severity] ?? severity;
}

function problemLabel(code: string): string {
  const labels: Record<string, string> = {
    ERRORS_IN_SITEMAPS: "Ошибки в sitemap",
    NOT_IN_SPRAV: "Нет в Яндекс Справочнике",
    NOT_MOBILE_FRIENDLY: "Не адаптирован под мобильные",
    DUPLICATE_CONTENT: "Дублирующийся контент",
    NO_METRIKA_COUNTER: "Нет счётчика Метрики",
  };
  return labels[code] ?? code.replace(/_/g, " ").toLowerCase();
}

function siteDataStatusLabel(site: YandexSiteAnalytics): string {
  const traffic = site.metrika ? "доступен" : "недоступен";
  const search = site.webmaster ? "доступен" : "недоступен";
  return `Трафик ${traffic}, поиск ${search}`;
}

function metrikaDashboardUrl(counterId: number): string {
  return `https://metrika.yandex.ru/dashboard?id=${counterId}`;
}

function handleTabListKeyDown(
  e: KeyboardEvent<HTMLDivElement>,
  siteKeys: string[],
  selectedKey: string,
  onSelect: (key: string) => void,
) {
  const idx = siteKeys.indexOf(selectedKey);
  if (idx === -1) return;

  let next = -1;
  if (e.key === "ArrowRight" || e.key === "ArrowDown") {
    e.preventDefault();
    next = (idx + 1) % siteKeys.length;
  } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
    e.preventDefault();
    next = (idx - 1 + siteKeys.length) % siteKeys.length;
  } else if (e.key === "Home") {
    e.preventDefault();
    next = 0;
  } else if (e.key === "End") {
    e.preventDefault();
    next = siteKeys.length - 1;
  }

  if (next === -1) return;
  const key = siteKeys[next];
  onSelect(key);
  document.getElementById(`analytics-tab-${key}`)?.focus();
}

function SiteCard({
  site,
  selected,
  onSelect,
  tabId,
  panelId,
}: {
  site: YandexSiteAnalytics;
  selected: boolean;
  onSelect: () => void;
  tabId: string;
  panelId: string;
}) {
  const hasProblems = (site.webmaster?.problems.length ?? 0) > 0;
  return (
    <div
      id={tabId}
      role="tab"
      tabIndex={selected ? 0 : -1}
      aria-selected={selected}
      aria-controls={panelId}
      className={`analytics-site-card${selected ? " is-selected" : ""}`}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
    >
      <div className="analytics-site-card__head">
        <span className="analytics-site-card__domain">{site.domain}</span>
        <span className="analytics-site-card__badges">
          {selected ? <span className="analytics-site-card__selected">Выбран</span> : null}
          {site.webmaster?.verified ? <span className="analytics-site-card__badge">Вебмастер</span> : null}
        </span>
      </div>
      <p className="analytics-site-card__label">{site.label}</p>
      <div className="analytics-site-card__metrics">
        <span>
          <strong>{formatNumber(site.metrika?.visits)}</strong> визитов
        </span>
        <span>
          <strong>{formatNumber(site.webmaster?.indexed)}</strong> в индексе
        </span>
        <span>
          <abbr title="индекс качества сайта" className="analytics-abbr">
            ИКС
          </abbr>{" "}
          <strong>{formatNumber(site.webmaster?.sqi)}</strong>
        </span>
      </div>
      {site.error ? (
        <details
          className="analytics-site-card__error-details"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <summary className="analytics-site-card__error">{formatUserError(site.error)}</summary>
          <p className="analytics-site-card__error-text">{site.error}</p>
        </details>
      ) : null}
      {hasProblems && !site.error ? (
        <p className="analytics-site-card__warn">{problemCountLabel(site.webmaster!.problems.length)}</p>
      ) : null}
    </div>
  );
}

function TrafficSparkline({ rows }: { rows: YandexMetrikaDay[] }) {
  const chronological = [...rows].reverse();
  const maxVisits = Math.max(...chronological.map((row) => row.visits), 1);
  const showLabels = chronological.length <= 14;

  return (
    <div className="analytics-sparkline" aria-hidden="true">
      {chronological.map((row) => (
        <div
          key={row.date}
          className="analytics-sparkline__col"
          title={`${formatChartDate(row.date)}: ${row.visits} визитов`}
        >
          <div
            className="analytics-sparkline__bar"
            style={{ height: `${Math.max(4, (row.visits / maxVisits) * 100)}%` }}
          />
          {showLabels ? (
            <span className="analytics-sparkline__label">{formatChartDate(row.date)}</span>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function DailyTable({ daily }: { daily: YandexSiteAnalytics["metrika"] }) {
  if (!daily || daily.daily.length === 0) {
    return <p className="muted">Нет данных за выбранный период</p>;
  }

  const maxVisits = Math.max(...daily.daily.map((row) => row.visits ?? 0));

  return (
    <>
      <TrafficSparkline rows={daily.daily} />
      <div className="analytics-table-wrap">
        <table className="analytics-table">
          <caption className="visually-hidden">Трафик по дням</caption>
          <thead>
            <tr>
              <th scope="col">Дата</th>
              <th scope="col">Визиты</th>
              <th scope="col">Пользователи</th>
              <th scope="col">Просмотры</th>
              <th scope="col">Отказы</th>
            </tr>
          </thead>
          <tbody>
            {daily.daily.map((row) => {
              const isPeak = maxVisits > 0 && row.visits === maxVisits;
              return (
                <tr key={row.date} className={isPeak ? "analytics-table__row--peak" : undefined}>
                  <td>{formatChartDate(row.date)}</td>
                  <td>{formatNumber(row.visits)}</td>
                  <td>{formatNumber(row.users)}</td>
                  <td>{formatNumber(row.pageviews)}</td>
                  <td>{row.bounce_rate != null ? `${row.bounce_rate.toFixed(1)}%` : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function StatCard({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: "default" | "success" | "attention";
}) {
  return (
    <div className={`analytics-stat${tone && tone !== "default" ? ` analytics-stat--${tone}` : ""}`}>
      <span className="analytics-stat__label">{label}</span>
      <span className="analytics-stat__value">{value}</span>
      {hint ? <span className="analytics-stat__hint">{hint}</span> : null}
    </div>
  );
}

export default function AnalyticsPage() {
  const [user, setUser] = useState<User | null>(null);
  const [days, setDays] = useState<number>(7);
  const [sites, setSites] = useState<YandexSiteAnalytics[]>([]);
  const [selectedKey, setSelectedKey] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const load = useCallback(
    async (showSpinner = true) => {
      if (showSpinner) setLoading(true);
      else setRefreshing(true);
      setError("");
      try {
        const data = await api<YandexOverview>(`/api/v1/yandex/overview?days=${days}`);
        setSites(data.sites);
        setLastUpdated(new Date());
        setSelectedKey((current) => {
          if (current && data.sites.some((s) => s.key === current)) return current;
          return data.sites[0]?.key ?? "";
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Ошибка загрузки");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [days],
  );

  useEffect(() => {
    if (!getToken()) {
      window.location.href = "/login?next=/analytics";
      return;
    }
    rememberRecent({
      id: "analytics",
      label: "Аналитика",
      href: "/analytics",
      external: false,
    });
    api<User>("/api/v1/auth/me")
      .then(setUser)
      .catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    if (!getToken()) return;
    load();
  }, [load]);

  const siteKeys = sites.map((s) => s.key);
  const selected = sites.find((s) => s.key === selectedKey);
  const sitesWithMetrika = sites.filter((s) => s.metrika);
  const totalVisits = sitesWithMetrika.reduce((sum, s) => sum + (s.metrika?.visits ?? 0), 0);
  const visitsHint =
    sitesWithMetrika.length > 0 && sitesWithMetrika.length < sites.length
      ? `из ${sitesWithMetrika.length} сайтов с Метрикой`
      : sitesWithMetrika.length === 0
        ? "нет данных Метрики"
        : undefined;
  const sitesWithIndex = sites.filter((s) => s.webmaster?.indexed != null);
  const totalIndexed = sitesWithIndex.reduce((sum, s) => sum + (s.webmaster?.indexed ?? 0), 0);
  const indexedHint =
    sitesWithIndex.length > 0 && sitesWithIndex.length < sites.length
      ? `из ${sitesWithIndex.length} сайтов с данными`
      : sitesWithIndex.length === 0
        ? "нет данных Вебмастера"
        : undefined;
  const problemCount = sites.reduce((sum, s) => sum + (s.webmaster?.problems.length ?? 0), 0);
  const initialLoading = loading && sites.length === 0;
  const isRefreshing = (loading || refreshing) && sites.length > 0;
  const selectedPanelId = selected ? `analytics-panel-${selected.key}` : undefined;

  return (
    <Shell userName={user?.name}>
      <div className="analytics-page">
        <header className="analytics-page__header">
          <div>
            <p className="eyebrow">Маркетинг</p>
            <h1 className="page-title">Аналитика</h1>
            <p className="page-lead">Трафик и поиск по сайтам · Метрика · Вебмастер</p>
          </div>
          <div className="analytics-toolbar">
            <label className="analytics-toolbar__days">
              Период
              <select
                className="input"
                value={days}
                onChange={(e) => setDays(Number(e.target.value))}
                disabled={loading || refreshing}
              >
                {DAY_OPTIONS.map((d) => (
                  <option key={d} value={d}>
                    {d} дн.
                  </option>
                ))}
              </select>
            </label>
            <span className="analytics-toolbar__status" aria-live="polite">
              {isRefreshing ? <span className="analytics-spinner" aria-hidden="true" /> : null}
              {(loading || refreshing) && !lastUpdated ? (
                <span className="analytics-toolbar__updated">Загрузка…</span>
              ) : lastUpdated ? (
                <span className="analytics-toolbar__updated">Обновлено {formatTime(lastUpdated)}</span>
              ) : null}
            </span>
            <button
              type="button"
              className="btn"
              onClick={() => load(false)}
              disabled={loading || refreshing}
            >
              {refreshing ? "Обновление…" : "Обновить"}
            </button>
          </div>
        </header>

        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}

        {initialLoading ? (
          <p className="empty-hint">Загружаем…</p>
        ) : sites.length === 0 ? (
          <p className="empty-hint">Нет данных. Проверьте подключение к Яндекс API и настройки сайтов.</p>
        ) : (
          <div
            className={`analytics-content${isRefreshing ? " is-refreshing" : ""}`}
            aria-busy={isRefreshing}
          >
            <div className="analytics-stats" aria-live="polite">
              <StatCard label="Сайтов" value={sites.length} />
              <StatCard
                label={`Визитов за ${days} дн.`}
                value={sitesWithMetrika.length > 0 ? formatNumber(totalVisits) : "—"}
                hint={visitsHint}
                tone="success"
              />
              <StatCard
                label="Страниц в индексе"
                value={sitesWithIndex.length > 0 ? formatNumber(totalIndexed) : "—"}
                hint={indexedHint}
              />
              <StatCard
                label="Проблем Вебмастера"
                value={problemCount}
                tone={problemCount > 0 ? "attention" : "default"}
              />
            </div>

            <section className="analytics-panel" aria-labelledby="analytics-sites-heading">
              <h2 id="analytics-sites-heading" className="section-title">
                Сайты
              </h2>
              <div
                className="analytics-site-grid"
                role="tablist"
                aria-orientation="horizontal"
                aria-labelledby="analytics-sites-heading"
                onKeyDown={(e) => handleTabListKeyDown(e, siteKeys, selectedKey, setSelectedKey)}
              >
                {sites.map((site) => (
                  <SiteCard
                    key={site.key}
                    site={site}
                    selected={site.key === selectedKey}
                    onSelect={() => setSelectedKey(site.key)}
                    tabId={`analytics-tab-${site.key}`}
                    panelId={`analytics-panel-${site.key}`}
                  />
                ))}
              </div>
            </section>

            {selected && selectedPanelId ? (
              <div
                id={selectedPanelId}
                role="tabpanel"
                aria-labelledby={`analytics-tab-${selected.key}`}
                className="analytics-detail"
              >
                <p
                  className="analytics-detail__status muted"
                  aria-label={siteDataStatusLabel(selected)}
                >
                  <span aria-hidden="true">
                    {selected.metrika ? "Трафик ✓" : "Трафик —"} ·{" "}
                    {selected.webmaster ? "Поиск ✓" : "Поиск —"}
                  </span>
                </p>

                <section className="analytics-panel">
                  <div className="analytics-panel-head">
                    <h2 className="section-title">Поиск — {selected.domain}</h2>
                    {selected.webmaster?.url ? (
                      <a
                        href={selected.webmaster.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-ghost"
                        aria-label={`Открыть ${selected.domain} в Яндекс Вебмастере`}
                      >
                        Вебмастер ↗
                      </a>
                    ) : null}
                  </div>
                  {selected.webmaster ? (
                    <>
                      <p className="muted">
                        {selected.webmaster.excluded != null ? (
                          <>Исключено из индекса: {formatNumber(selected.webmaster.excluded)} · </>
                        ) : null}
                        Верификация: {selected.webmaster.verified ? "пройдена" : "не пройдена"}
                        {selected.webmaster.sqi != null ? (
                          <>
                            {" "}
                            ·{" "}
                            <abbr title="индекс качества сайта" className="analytics-abbr">
                              ИКС
                            </abbr>{" "}
                            {formatNumber(selected.webmaster.sqi)}
                          </>
                        ) : null}
                      </p>
                      {selected.webmaster.problems.length > 0 ? (
                        <ul className="analytics-problems">
                          {selected.webmaster.problems.map((p) => (
                            <li
                              key={p.code}
                              className={`analytics-problem analytics-problem--${severityTone(p.severity)}`}
                            >
                              <span className="analytics-problem__severity">
                                {severityLabel(p.severity)}
                              </span>
                              <span className="analytics-problem__code">{problemLabel(p.code)}</span>
                              {p.updated ? (
                                <span className="analytics-problem__date">
                                  {new Date(p.updated).toLocaleDateString("ru-RU")}
                                </span>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="muted">Активных проблем нет</p>
                      )}
                    </>
                  ) : (
                    <p className="muted">
                      {selected.error ? formatUserError(selected.error) : "Данные Вебмастера недоступны"}
                    </p>
                  )}
                </section>

                <section className="analytics-panel">
                  <div className="analytics-panel-head">
                    <h2 className="section-title">Трафик — {selected.domain}</h2>
                    {selected.metrika ? (
                      <a
                        href={metrikaDashboardUrl(selected.metrika.counter_id)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-ghost"
                        aria-label={`Открыть счётчик ${selected.domain} в Яндекс Метрике`}
                      >
                        Метрика ↗
                      </a>
                    ) : null}
                  </div>
                  {selected.metrika ? (
                    <>
                      <p className="muted">
                        Счётчик {selected.metrika.counter_id} — {selected.metrika.counter_name} ·{" "}
                        {formatNumber(selected.metrika.visits)} визитов за период
                      </p>
                      <DailyTable daily={selected.metrika} />
                    </>
                  ) : (
                    <p className="muted">Счётчик Метрики не настроен для этого сайта</p>
                  )}
                </section>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </Shell>
  );
}
