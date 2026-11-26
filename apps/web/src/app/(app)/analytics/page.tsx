"use client";

import { useCallback, useEffect, useState, type KeyboardEvent } from "react";
import { Shell } from "@/components/Shell";
import {
  api,
  User,
  YandexMetrikaDay,
  YandexOverview,
  YandexSiteAnalytics,
} from "@/lib/api";
import { canAccessDogfoodModule } from "@/lib/org-gates";
import { rememberRecent } from "@/lib/recent";

const DAY_OPTIONS = [7, 14, 30] as const;

function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined) return "-";
  // ru-RU uses wide NBSP as thousands separator; thin space keeps digits readable
  return value.toLocaleString("ru-RU").replace(/[\u00A0\u202F\s]/g, "\u2009");
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}

function formatChartDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (match) {
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return date.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
}

function dayNum(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (match) return String(Number(match[3]));
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return String(date.getDate());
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
    return "Нет доступа к API Яндекса: проверьте токен";
  }
  if (raw.includes("HTTP 404") && raw.toLowerCase().includes("webmaster")) {
    return "Данные Вебмастера недоступны для этого сайта";
  }
  const cleaned = raw.replace(/^Webmaster:\s*/i, "").replace(/^Metrika:\s*/i, "");
  if (cleaned.length > 100) return `${cleaned.slice(0, 97)}...`;
  return cleaned;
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

function isSevere(severity: string): boolean {
  return severity === "CRITICAL" || severity === "FATAL" || severity === "POSSIBLE_PROBLEM";
}

function metrikaDashboardUrl(counterId: number): string {
  return `https://metrika.yandex.ru/dashboard?id=${counterId}`;
}

function sitePublicUrl(site: YandexSiteAnalytics): string {
  const fromWm = site.webmaster?.site_url?.trim();
  if (fromWm) return fromWm;
  return `https://${site.domain}`;
}

function handleListKeyDown(
  e: KeyboardEvent<HTMLDivElement>,
  siteKeys: string[],
  selectedKey: string,
  onSelect: (key: string) => void,
) {
  const idx = siteKeys.indexOf(selectedKey);
  if (idx === -1) return;

  let next = -1;
  if (e.key === "ArrowDown" || e.key === "ArrowRight") {
    e.preventDefault();
    next = (idx + 1) % siteKeys.length;
  } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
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
  document.getElementById(`analytics-site-${key}`)?.focus();
}

function MiniSpark({ rows }: { rows: YandexMetrikaDay[] }) {
  if (!rows.length) return <span className="an-mini-spark an-mini-spark--empty" aria-hidden="true" />;
  const chronological = [...rows].reverse();
  const max = Math.max(...chronological.map((r) => r.visits), 1);
  return (
    <span className="an-mini-spark" aria-hidden="true">
      {chronological.map((row) => (
        <span
          key={row.date}
          className="an-mini-spark__bar"
          style={{ height: `${Math.max(12, (row.visits / max) * 100)}%` }}
        />
      ))}
    </span>
  );
}

function TrafficChart({ rows }: { rows: YandexMetrikaDay[] }) {
  const data = [...rows].reverse();
  const maxVisits = Math.max(...data.map((row) => row.visits), 1);
  const mid = Math.round(maxVisits / 2);
  const w = 720;
  const h = 168;
  const padL = 40;
  const padR = 10;
  const padT = 10;
  const padB = 22;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const n = data.length;
  const slot = plotW / n;
  const barW = Math.max(4, slot * 0.62);
  const yAt = (v: number) => padT + plotH - (v / maxVisits) * plotH;

  const ticks = [
    { v: maxVisits, label: formatNumber(maxVisits) },
    { v: mid, label: formatNumber(mid) },
    { v: 0, label: "0" },
  ];

  return (
    <div className="an-chart">
      <svg
        className="an-chart__svg"
        viewBox={`0 0 ${w} ${h}`}
        role="img"
        aria-label="Визиты по дням"
      >
        {ticks.map((t) => (
          <g key={t.v}>
            <line
              className="an-chart__grid"
              x1={padL}
              x2={w - padR}
              y1={yAt(t.v)}
              y2={yAt(t.v)}
            />
            <text className="an-chart__ytick" x={padL - 6} y={yAt(t.v)} dy="0.35em" textAnchor="end">
              {t.label}
            </text>
          </g>
        ))}
        {data.map((row, i) => {
          const x = padL + i * slot + (slot - barW) / 2;
          const barH = Math.max(2, (row.visits / maxVisits) * plotH);
          const y = padT + plotH - barH;
          const isPeak = row.visits === maxVisits && maxVisits > 0;
          return (
            <g key={row.date}>
              <title>{`${formatChartDate(row.date)}: ${formatNumber(row.visits)} визитов`}</title>
              <rect
                className={`an-chart__bar${isPeak ? " is-peak" : ""}`}
                x={x}
                y={y}
                width={barW}
                height={barH}
                rx={2}
              />
              <text className="an-chart__xtick" x={x + barW / 2} y={h - 6} textAnchor="middle">
                {dayNum(row.date)}
              </text>
            </g>
          );
        })}
      </svg>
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
    async (showSpinner = true, me?: User | null) => {
      const actor = me ?? user;
      if (actor && !canAccessDogfoodModule(actor, "analytics")) {
        setSites([]);
        setLoading(false);
        setRefreshing(false);
        return;
      }
      if (showSpinner) setLoading(true);
      else setRefreshing(true);
      setError("");
      try {
        const data = await api<YandexOverview>(`/api/v1/yandex/overview?days=${days}`);
        setSites(data.sites);
        setLastUpdated(new Date());
        setSelectedKey((current) => {
          if (current && data.sites.some((s) => s.key === current)) return current;
          const requested = new URLSearchParams(window.location.search).get("site");
          if (requested && data.sites.some((s) => s.key === requested)) return requested;
          return data.sites[0]?.key ?? "";
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Ошибка загрузки");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [days, user],
  );

  useEffect(() => {
    rememberRecent({
      id: "analytics",
      label: "Аналитика",
      href: "/analytics",
      external: false,
    });
    api<User>("/api/v1/auth/me")
      .then((u) => {
        setUser(u);
        if (canAccessDogfoodModule(u, "analytics")) {
          load(true, u);
        } else {
          setLoading(false);
        }
      })
      .catch((e) => {
        setError(e.message);
        setLoading(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!user || !canAccessDogfoodModule(user, "analytics")) return;
    load();
  }, [days]); // eslint-disable-line react-hooks/exhaustive-deps

  const siteKeys = sites.map((s) => s.key);
  const selected = sites.find((s) => s.key === selectedKey);
  const sitesWithMetrika = sites.filter((s) => s.metrika);
  const totalVisits = sitesWithMetrika.reduce((sum, s) => sum + (s.metrika?.visits ?? 0), 0);
  const sitesWithIndex = sites.filter((s) => s.webmaster?.indexed != null);
  const totalIndexed = sitesWithIndex.reduce((sum, s) => sum + (s.webmaster?.indexed ?? 0), 0);
  const problemCount = sites.reduce((sum, s) => sum + (s.webmaster?.problems.length ?? 0), 0);
  const initialLoading = loading && sites.length === 0;
  const isRefreshing = (loading || refreshing) && sites.length > 0;
  const panelId = selected ? `analytics-panel-${selected.key}` : undefined;
  const peakVisits = selected?.metrika
    ? Math.max(...selected.metrika.daily.map((r) => r.visits ?? 0), 0)
    : 0;

  if (user && !canAccessDogfoodModule(user, "analytics")) {
    return (
      <Shell userName={user.name} userModules={user.modules} userRole={user.role}>
        <div className="people-denied" role="status">
          <p className="people-denied__title">Только для WorldCash</p>
          <p className="people-denied__text">Аналитика доступна только организации WorldCash.</p>
        </div>
      </Shell>
    );
  }

  return (
    <Shell userName={user?.name} userModules={user?.modules} userRole={user?.role}>
      <div className={`an${isRefreshing ? " is-refreshing" : ""}`}>
        <div className="an-top" role="toolbar" aria-label="Период и обновление">
          <div className="an-period" role="group" aria-label="Период">
            {DAY_OPTIONS.map((d) => (
              <button
                key={d}
                type="button"
                className={`an-period__btn${days === d ? " is-active" : ""}`}
                aria-pressed={days === d}
                disabled={loading || refreshing}
                onClick={() => setDays(d)}
              >
                {d} дн.
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn"
            onClick={() => load(false)}
            disabled={loading || refreshing}
          >
            {refreshing ? "Обновление…" : "Обновить"}
          </button>
          <span className="an-top__meta" aria-live="polite">
            {isRefreshing ? <span className="an-spinner" aria-hidden="true" /> : null}
            {lastUpdated ? `обновлено ${formatTime(lastUpdated)}` : loading ? "загрузка…" : null}
          </span>
        </div>

        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}

        {initialLoading ? (
          <p className="empty-hint">Загружаем…</p>
        ) : sites.length === 0 ? (
          <p className="empty-hint">
            Нет данных. Проверьте OAuth-токен Яндекса и список сайтов в tenants/wcb.
          </p>
        ) : (
          <>
            <p className="an-summary" aria-live="polite">
              <span>
                <strong className="an-num">{formatNumber(totalVisits)}</strong> визитов
              </span>
              <span className="an-summary__sep" aria-hidden="true">
                ·
              </span>
              <span>
                <strong className="an-num">{formatNumber(totalIndexed)}</strong> в индексе
              </span>
              <span className="an-summary__sep" aria-hidden="true">
                ·
              </span>
              <span className={problemCount > 0 ? "an-summary__warn" : undefined}>
                <strong className="an-num">{formatNumber(problemCount)}</strong>{" "}
                {problemCount === 1 ? "проблема" : problemCount > 1 && problemCount < 5 ? "проблемы" : "проблем"}
              </span>
              <span className="an-summary__sep" aria-hidden="true">
                ·
              </span>
              <span>
                <strong className="an-num">{sites.length}</strong> сайтов
              </span>
            </p>

            <div className="an-split">
              <nav className="an-rail" aria-label="Сайты">
                <div
                  className="an-rail__list"
                  role="tablist"
                  aria-orientation="vertical"
                  onKeyDown={(e) => handleListKeyDown(e, siteKeys, selectedKey, setSelectedKey)}
                >
                  {sites.map((site) => {
                    const selectedSite = site.key === selectedKey;
                    const problems = site.webmaster?.problems.length ?? 0;
                    return (
                      <button
                        key={site.key}
                        id={`analytics-site-${site.key}`}
                        type="button"
                        role="tab"
                        tabIndex={selectedSite ? 0 : -1}
                        aria-selected={selectedSite}
                        aria-controls={`analytics-panel-${site.key}`}
                        className={`an-rail__item${selectedSite ? " is-active" : ""}${site.error ? " has-error" : ""}${problems > 0 && !site.error ? " has-warn" : ""}`}
                        onClick={() => setSelectedKey(site.key)}
                      >
                        <span className="an-rail__domain">{site.domain}</span>
                        <span className="an-rail__metrics">
                          <span className="an-num">{formatNumber(site.metrika?.visits)}</span>
                          <span className="an-rail__idx an-num" title="Страниц в индексе">
                            {formatNumber(site.webmaster?.indexed)}
                          </span>
                          <MiniSpark rows={site.metrika?.daily ?? []} />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </nav>

              {selected && panelId ? (
                <article
                  id={panelId}
                  role="tabpanel"
                  aria-labelledby={`analytics-site-${selected.key}`}
                  className="an-report"
                >
                  <header className="an-report__head">
                    <div>
                      <h2 className="an-report__domain">{selected.domain}</h2>
                      <p className="an-report__label">{selected.label}</p>
                    </div>
                    <div className="an-report__links">
                      <a
                        href={sitePublicUrl(selected)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="an-ext"
                      >
                        Сайт
                      </a>
                      {selected.webmaster?.url ? (
                        <a
                          href={selected.webmaster.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="an-ext"
                        >
                          Вебмастер
                        </a>
                      ) : null}
                      {selected.metrika ? (
                        <a
                          href={metrikaDashboardUrl(selected.metrika.counter_id)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="an-ext"
                        >
                          Метрика
                        </a>
                      ) : null}
                    </div>
                  </header>

                  {selected.error ? (
                    <p className="an-note an-note--error">{formatUserError(selected.error)}</p>
                  ) : null}

                  <div className="an-report__cols">
                  <section className="an-block" aria-labelledby="an-search-title">
                    <div className="an-block__head">
                      <h3 id="an-search-title" className="an-block__title">
                        Поиск
                      </h3>
                      {selected.webmaster ? (
                        <p className="an-block__meta">
                          <span className="an-num">{formatNumber(selected.webmaster.indexed)}</span> в
                          индексе
                          {selected.webmaster.excluded != null ? (
                            <>
                              {" "}
                              · исключено{" "}
                              <span className="an-num">{formatNumber(selected.webmaster.excluded)}</span>
                            </>
                          ) : null}
                          {selected.webmaster.sqi != null ? (
                            <>
                              {" "}
                              · ИКС <span className="an-num">{formatNumber(selected.webmaster.sqi)}</span>
                            </>
                          ) : null}
                          {" · "}
                          {selected.webmaster.verified ? "верифицирован" : "без верификации"}
                        </p>
                      ) : (
                        <p className="an-block__meta">Нет данных Вебмастера</p>
                      )}
                    </div>

                    {selected.webmaster && selected.webmaster.problems.length > 0 ? (
                      <ul className="an-issues">
                        {selected.webmaster.problems.map((p) => (
                          <li
                            key={p.code}
                            className={`an-issues__item${isSevere(p.severity) ? " is-severe" : ""}`}
                          >
                            <span className="an-issues__sev">{severityLabel(p.severity)}</span>
                            <span className="an-issues__name">{problemLabel(p.code)}</span>
                            {p.updated ? (
                              <time className="an-issues__date" dateTime={p.updated}>
                                {new Date(p.updated).toLocaleDateString("ru-RU")}
                              </time>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    ) : selected.webmaster ? (
                      <p className="an-block__ok">Активных проблем нет</p>
                    ) : null}
                  </section>

                  <section className="an-block" aria-labelledby="an-traffic-title">
                    <div className="an-block__head">
                      <h3 id="an-traffic-title" className="an-block__title">
                        Трафик
                      </h3>
                      {selected.metrika ? (
                        <p className="an-block__meta">
                          <span className="an-num">{formatNumber(selected.metrika.visits)}</span> визитов
                          за период · счётчик {selected.metrika.counter_id}
                        </p>
                      ) : (
                        <p className="an-block__meta">Счётчик Метрики не настроен</p>
                      )}
                    </div>

                    {selected.metrika && selected.metrika.daily.length > 0 ? (
                      <>
                        <TrafficChart rows={selected.metrika.daily} />
                        <div className="an-table-wrap">
                          <table className="an-table">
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
                              {selected.metrika.daily.map((row) => (
                                <tr
                                  key={row.date}
                                  className={
                                    peakVisits > 0 && row.visits === peakVisits
                                      ? "is-peak"
                                      : undefined
                                  }
                                >
                                  <td>{formatChartDate(row.date)}</td>
                                  <td className="an-num">{formatNumber(row.visits)}</td>
                                  <td className="an-num">{formatNumber(row.users)}</td>
                                  <td className="an-num">{formatNumber(row.pageviews)}</td>
                                  <td className="an-num">
                                    {row.bounce_rate != null ? `${row.bounce_rate.toFixed(1)}%` : "-"}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </>
                    ) : null}
                  </section>
                  </div>
                </article>
              ) : null}
            </div>
          </>
        )}
      </div>
    </Shell>
  );
}
