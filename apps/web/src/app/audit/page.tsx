"use client";

import { useCallback, useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { api, User } from "@/lib/api";

type AuditEvent = {
  id: string;
  org_id: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_email: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  meta: Record<string, unknown>;
  ip: string | null;
  created_at: string | null;
};

const ACTION_LABELS: Record<string, string> = {
  login: "Вход",
  login_failed: "Неудачный вход",
  logout: "Выход",
  create: "Создание",
  update: "Изменение",
  delete: "Удаление",
  reveal: "Показ секрета",
  reset_password: "Сброс пароля",
  refresh: "Обновление",
};

const ENTITY_LABELS: Record<string, string> = {
  session: "Сессия",
  user: "Пользователь",
  access: "Доступ",
  counterparty: "Контрагент",
  project: "Проект",
  resource: "Ресурс",
  resource_link: "Связь",
  integration: "Интеграция",
};

const FILTERS: { id: string; label: string; action?: string; entity_type?: string }[] = [
  { id: "all", label: "Все" },
  { id: "reveal", label: "Секреты", action: "reveal" },
  { id: "access", label: "Доступы", entity_type: "access" },
  { id: "user", label: "Люди", entity_type: "user" },
  { id: "session", label: "Сессии", entity_type: "session" },
];

function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

function entityLabel(type: string | null): string {
  if (!type) return "—";
  return ENTITY_LABELS[type] ?? type;
}

function formatWhen(iso: string | null): string {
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

function metaSummary(ev: AuditEvent): string {
  const m = ev.meta || {};
  const bits: string[] = [];
  if (typeof m.email === "string") bits.push(m.email);
  if (typeof m.name === "string") bits.push(m.name);
  if (typeof m.label === "string") bits.push(m.label);
  if (m.secret_changed === true) bits.push("пароль изменён");
  if (m.has_secret === true && ev.action === "create") bits.push("с секретом");
  if (m.ok === false && typeof m.error === "string") bits.push(m.error.slice(0, 80));
  if (typeof m.role === "string" && ev.entity_type === "user") bits.push(`роль ${m.role}`);
  return bits.join(" · ") || "—";
}

export default function AuditPage() {
  const [me, setMe] = useState<User | null>(null);
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [filter, setFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (filterId: string) => {
    setLoading(true);
    setError("");
    try {
      const meRes = await api<User>("/api/v1/auth/me");
      setMe(meRes);
      if (meRes.role !== "admin") {
        setEvents([]);
        return;
      }
      const f = FILTERS.find((x) => x.id === filterId) ?? FILTERS[0];
      const qs = new URLSearchParams({ limit: "100" });
      if (f.action) qs.set("action", f.action);
      if (f.entity_type) qs.set("entity_type", f.entity_type);
      const list = await api<AuditEvent[]>(`/api/v1/audit?${qs}`);
      setEvents(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка загрузки");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(filter);
  }, [filter, load]);

  if (me && me.role !== "admin") {
    return (
      <Shell userName={me.name} userModules={me.modules} userRole={me.role}>
        <div className="audit">
          <header className="people__head">
            <h1 className="page-title">Журнал</h1>
          </header>
          <div className="people-denied" role="status">
            <p className="people-denied__title">Только для администраторов</p>
            <p className="people-denied__text">
              Журнал действий доступен роли «Админ».
            </p>
          </div>
        </div>
      </Shell>
    );
  }

  return (
    <Shell userName={me?.name} userModules={me?.modules} userRole={me?.role}>
      <div className="audit">
        <header className="people__head">
          <div className="people__head-text">
            <h1 className="page-title">Журнал</h1>
            <p className="page-lead">
              Кто что менял и кто открывал секреты. Записи только добавляются, не правятся.
            </p>
          </div>
          <button
            className="btn"
            type="button"
            onClick={() => void load(filter)}
            disabled={loading}
          >
            Обновить
          </button>
        </header>

        <div className="people-segs audit__filters" role="tablist" aria-label="Фильтр журнала">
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

        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}

        {loading ? <p className="muted">Загрузка…</p> : null}

        {!loading && events.length === 0 ? (
          <p className="muted">Пока нет записей.</p>
        ) : null}

        {!loading && events.length > 0 ? (
          <div className="audit-table-wrap">
            <table className="audit-table">
              <thead>
                <tr>
                  <th>Когда</th>
                  <th>Кто</th>
                  <th>Действие</th>
                  <th>Объект</th>
                  <th>Детали</th>
                  <th>IP</th>
                </tr>
              </thead>
              <tbody>
                {events.map((ev) => (
                  <tr key={ev.id} className={ev.action === "reveal" ? "is-sensitive" : undefined}>
                    <td className="audit-table__when">{formatWhen(ev.created_at)}</td>
                    <td>
                      <div className="audit-table__actor">
                        <span>{ev.actor_name || "—"}</span>
                        {ev.actor_email ? (
                          <span className="audit-table__email">{ev.actor_email}</span>
                        ) : null}
                      </div>
                    </td>
                    <td>
                      <span className={`audit-pill audit-pill--${ev.action}`}>
                        {actionLabel(ev.action)}
                      </span>
                    </td>
                    <td>
                      <div className="audit-table__entity">
                        <span>{entityLabel(ev.entity_type)}</span>
                        {ev.entity_id ? (
                          <code className="audit-table__id">{ev.entity_id.slice(0, 8)}</code>
                        ) : null}
                      </div>
                    </td>
                    <td className="audit-table__meta">{metaSummary(ev)}</td>
                    <td className="audit-table__ip">{ev.ip || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </Shell>
  );
}
