"use client";

import { useCallback, useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { api, User } from "@/lib/api";
import { isWcbOrg } from "@/lib/org-gates";
import { isAdminRole } from "@/lib/roles";

type Status = "ok" | "warn" | "crit" | "unknown";
type Level = "info" | "warn" | "crit" | "ok";

type Check = {
  key: string;
  name?: string;
  status: Status;
  value?: string | number | null;
  title?: string;
  ts?: string | null;
};

type HostState = {
  host: string;
  worst: Status;
  reported_at: string;
  stale: boolean;
  counts: Record<Status, number>;
  checks: Check[];
};

type StatusResponse = {
  has_data: boolean;
  worst: Status | null;
  stale: boolean;
  hosts: HostState[];
};

type InfraEvent = {
  id: string;
  host: string;
  level: Level;
  key: string;
  title: string;
  text: string;
  event_ts: string;
};

const PAGE = 30;
const REFRESH_MS = 60_000;

const STATUS_LABEL: Record<Status, string> = {
  ok: "В норме",
  warn: "Внимание",
  crit: "Сбой",
  unknown: "Нет данных",
};
const STATUS_ORDER: Record<Status, number> = { crit: 0, warn: 1, unknown: 2, ok: 3 };
const LEVEL_LABEL: Record<Level, string> = {
  crit: "Критично",
  warn: "Внимание",
  ok: "Восстановлено",
  info: "Сводка",
};
const FILTERS: { id: string; label: string; level?: string }[] = [
  { id: "all", label: "Все" },
  { id: "problems", label: "Проблемы", level: "warn,crit" },
  { id: "ok", label: "Восстановления", level: "ok" },
  { id: "info", label: "Сводки", level: "info" },
];

function formatWhen(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function ago(iso: string | null | undefined): string {
  if (!iso) return "—";
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (Number.isNaN(min)) return "—";
  if (min < 1) return "только что";
  if (min < 60) return `${min} мин назад`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} ч назад`;
  return `${Math.floor(h / 24)} дн назад`;
}

export default function InfraPage() {
  const [me, setMe] = useState<User | null>(null);
  const [state, setState] = useState<StatusResponse | null>(null);
  const [events, setEvents] = useState<InfraEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const allowed = !!me && isWcbOrg(me.org_id) && isAdminRole(me.role);

  const loadEvents = useCallback(async (filterId: string, offset: number) => {
    const f = FILTERS.find((x) => x.id === filterId) ?? FILTERS[0];
    const qs = new URLSearchParams({ limit: String(PAGE), offset: String(offset) });
    if (f.level) qs.set("level", f.level);
    const res = await api<{ total: number; items: InfraEvent[] }>(`/api/v1/infra/events?${qs}`);
    setTotal(res.total);
    setEvents((prev) => (offset === 0 ? res.items : [...prev, ...res.items]));
  }, []);

  const load = useCallback(
    async (filterId: string, quiet = false) => {
      if (!quiet) setLoading(true);
      setError("");
      try {
        const meRes = me ?? (await api<User>("/api/v1/auth/me"));
        setMe(meRes);
        if (!(isWcbOrg(meRes.org_id) && isAdminRole(meRes.role))) return;
        setState(await api<StatusResponse>("/api/v1/infra/status"));
        await loadEvents(filterId, 0);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Ошибка загрузки");
      } finally {
        setLoading(false);
      }
    },
    [me, loadEvents],
  );

  useEffect(() => {
    void load(filter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  useEffect(() => {
    if (!allowed) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void load(filter, true);
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [allowed, filter, load]);

  if (me && !allowed) {
    return (
      <Shell userName={me.name} userModules={me.modules} userRole={me.role}>
        <div className="infra">
          <div className="people-denied" role="status">
            <p className="people-denied__title">Только для WorldCash</p>
            <p className="people-denied__text">
              Состояние сервера доступно администраторам организации WorldCash.
            </p>
          </div>
        </div>
      </Shell>
    );
  }

  const stale = !!state?.stale;
  const worst = state?.worst ?? null;
  const headStatus: Status | "stale" | "none" = !state?.has_data ? "none" : stale ? "stale" : (worst as Status);
  const headLabel =
    !state
      ? "Загрузка…"
      : headStatus === "none"
      ? "Данных ещё нет"
      : headStatus === "stale"
        ? "Данные устарели"
        : worst === "ok"
          ? "Всё в порядке"
          : worst === "crit"
            ? "Есть сбои"
            : worst === "warn"
              ? "Есть предупреждения"
              : "Часть проверок без данных";
  const latest = state?.hosts.reduce<string | null>(
    (acc, h) => (!acc || h.reported_at > acc ? h.reported_at : acc),
    null,
  );

  return (
    <Shell userName={me?.name} userModules={me?.modules} userRole={me?.role}>
      <div className="infra">
        <div className={`infra-head infra-head--${headStatus}`}>
          <div>
            <p className="infra-head__title">{headLabel}</p>
            <p className="infra-head__meta">
              {latest
                ? `Последние данные: ${formatWhen(latest)} (${ago(latest)})`
                : state
                  ? "Сервер ещё не присылал данных."
                  : " "}
            </p>
          </div>
          <button className="btn" type="button" onClick={() => void load(filter)} disabled={loading}>
            Обновить
          </button>
        </div>

        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}

        {stale ? (
          <p className="infra-note" role="status">
            Снимок состояния старше 30 минут: мониторинг на сервере не присылает данные. Показано последнее известное
            состояние.
          </p>
        ) : null}

        {state && !state.has_data ? (
          <div className="people-empty">
            <p className="people-empty__title">Данных с сервера ещё не было</p>
            <p className="people-empty__text">
              Состояние появится, как только сервер пришлёт первый снимок проверок. Настройка приёма описана в
              docs/infra-monitoring.md.
            </p>
          </div>
        ) : null}

        {state?.hosts.map((h) => {
          const checks = [...h.checks].sort(
            (a, b) =>
              STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
              (a.name || a.key).localeCompare(b.name || b.key, "ru"),
          );
          return (
            <section key={h.host} className="infra-section" aria-label={`Проверки ${h.host}`}>
              <h2 className="infra-section__title">
                {h.host}
                <span className="infra-section__sub">
                  {h.counts.crit ? `сбоев: ${h.counts.crit} · ` : ""}
                  {h.counts.warn ? `предупреждений: ${h.counts.warn} · ` : ""}
                  проверок: {h.checks.length}
                </span>
              </h2>
              {checks.length === 0 ? (
                <p className="muted">В снимке нет проверок.</p>
              ) : (
                <div className="audit-table-wrap">
                  <table className="audit-table infra-table">
                    <thead>
                      <tr>
                        <th>Проверка</th>
                        <th>Статус</th>
                        <th>Значение</th>
                        <th className="infra-table__when-h">Проверено</th>
                      </tr>
                    </thead>
                    <tbody>
                      {checks.map((c) => (
                        <tr key={c.key}>
                          <td>
                            <div className="infra-table__name">{c.name || c.key}</div>
                            {c.title ? <div className="infra-table__note">{c.title}</div> : null}
                          </td>
                          <td>
                            <span className={`infra-pill infra-pill--${c.status}`}>{STATUS_LABEL[c.status]}</span>
                          </td>
                          <td className="infra-table__value">{c.value ?? "—"}</td>
                          <td className="audit-table__when infra-table__when">{ago(c.ts ?? h.reported_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          );
        })}

        <section className="infra-section" aria-label="События">
          <h2 className="infra-section__title">События</h2>
          <div className="people-segs" role="tablist" aria-label="Фильтр событий">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={filter === f.id}
                className={`people-seg${filter === f.id ? " is-active" : ""}`}
                onClick={() => setFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>
          {!loading && events.length === 0 ? <p className="muted">Событий пока нет.</p> : null}
          {events.length > 0 ? (
            <ul className="infra-events">
              {events.map((ev) => (
                <li key={ev.id} className={`infra-event infra-event--${ev.level}`}>
                  <div className="infra-event__top">
                    <span className={`infra-pill infra-pill--lvl-${ev.level}`}>{LEVEL_LABEL[ev.level]}</span>
                    <span className="infra-event__when">{formatWhen(ev.event_ts)}</span>
                    <code className="audit-table__id">{ev.key}</code>
                  </div>
                  <p className="infra-event__title">{ev.title}</p>
                  {ev.text ? <p className="infra-event__text">{ev.text}</p> : null}
                </li>
              ))}
            </ul>
          ) : null}
          {events.length < total ? (
            <button className="btn" type="button" onClick={() => void loadEvents(filter, events.length)}>
              Показать ещё ({total - events.length})
            </button>
          ) : null}
        </section>
      </div>
    </Shell>
  );
}
