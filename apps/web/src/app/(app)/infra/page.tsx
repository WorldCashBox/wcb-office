"use client";

import { useCallback, useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { api, User } from "@/lib/api";
import { isWcbOrg } from "@/lib/org-gates";
import { isAdminRole } from "@/lib/roles";
import {
  GROUP_LABELS,
  attentionChecks,
  eventTitle,
  groupChecks,
  type Check,
  type Level,
  type Status,
} from "./model";

type HostState = {
  host: string;
  host_label?: string | null;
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
  host_label?: string | null;
  level: Level;
  key: string;
  title: string;
  text: string;
  hint?: string | null;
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
const LEVEL_LABEL: Record<Level, string> = {
  crit: "Проблема",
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

function CheckDetails({ check, reportedAt }: { check: Check; reportedAt: string }) {
  return (
    <dl className="infra-facts">
      {check.title ? (
        <>
          <dt>Что показала проверка</dt>
          <dd>{check.title}</dd>
        </>
      ) : null}
      <dt>Значение</dt>
      <dd>{check.value ?? "—"}</dd>
      <dt>Проверено</dt>
      <dd>
        {formatWhen(check.ts ?? reportedAt)} ({ago(check.ts ?? reportedAt)})
      </dd>
    </dl>
  );
}

function HostBlock({ host }: { host: HostState }) {
  const attention = attentionChecks(host.checks);
  const groups = groupChecks(host.checks);
  return (
    <section className="infra-host" aria-label={host.host_label || host.host}>
      <h2 className="infra-host__title">{host.host_label || host.host}</h2>

      {attention.length > 0 ? (
        <div className="infra-attn" role="list" aria-label="Требует внимания">
          <h3 className="infra-section__title">Требует внимания</h3>
          {attention.map((c) => (
            <div key={c.key} role="listitem" className={`infra-card infra-card--${c.status}`}>
              <div className="infra-card__top">
                <span className={`infra-pill infra-pill--${c.status}`}>{STATUS_LABEL[c.status]}</span>
                <span className="infra-card__name">{c.name || c.key}</span>
                {c.value !== null && c.value !== undefined && c.value !== "" ? (
                  <span className="infra-card__value">{c.value}</span>
                ) : null}
              </div>
              {c.hint ? <p className="infra-card__hint">{c.hint}</p> : null}
              <details className="infra-more">
                <summary>Подробности</summary>
                <CheckDetails check={c} reportedAt={host.reported_at} />
              </details>
            </div>
          ))}
        </div>
      ) : null}

      <div className="infra-groups">
        {groups.map((g) => (
          <details key={g.id} className="infra-group">
            <summary className="infra-group__head">
              <span className="infra-group__name">{GROUP_LABELS[g.id] ?? g.id}</span>
              <span className="infra-group__count">
                {g.ok} в норме
                {g.problems ? ` · требуют внимания: ${g.problems}` : ""}
              </span>
            </summary>
            <ul className="infra-group__list">
              {g.checks.map((c) => (
                <li key={c.key} className="infra-row">
                  <span className="infra-row__name">{c.name || c.key}</span>
                  <span className="infra-row__value">{c.value ?? "—"}</span>
                  <span className={`infra-pill infra-pill--${c.status}`}>{STATUS_LABEL[c.status]}</span>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
    </section>
  );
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
  const attentionTotal = (state?.hosts ?? []).reduce((n, h) => n + attentionChecks(h.checks).length, 0);
  const headLabel = !state
    ? "Загрузка…"
    : headStatus === "none"
      ? "Данных ещё нет"
      : headStatus === "stale"
        ? "Данные устарели"
        : attentionTotal === 0
          ? "Всё в порядке"
          : `Требует внимания: ${attentionTotal}`;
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

        {state?.hosts.map((h) => <HostBlock key={h.host} host={h} />)}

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
                  <details className="infra-more infra-more--event">
                    <summary>
                      <span className="infra-event__top">
                        <span className={`infra-pill infra-pill--lvl-${ev.level}`}>{LEVEL_LABEL[ev.level]}</span>
                        <span className="infra-event__when">{formatWhen(ev.event_ts)}</span>
                      </span>
                      <span className="infra-event__title">{eventTitle(ev)}</span>
                      {ev.hint ? <span className="infra-event__hint">{ev.hint}</span> : null}
                    </summary>
                    <dl className="infra-facts">
                      <dt>Проверка</dt>
                      <dd>
                        <code className="audit-table__id">{ev.key}</code>
                      </dd>
                      <dt>Сервер</dt>
                      <dd>{ev.host_label || ev.host}</dd>
                      {ev.text ? (
                        <>
                          <dt>Подробности</dt>
                          <dd className="infra-event__text">{ev.text}</dd>
                        </>
                      ) : null}
                    </dl>
                  </details>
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
