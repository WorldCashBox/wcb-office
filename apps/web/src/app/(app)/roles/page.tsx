"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Shell } from "@/components/Shell";
import { api, User } from "@/lib/api";
import { isAdminRole } from "@/lib/roles";
import {
  ModuleOption,
  WorkspaceConfiguration,
  WorkspaceRole,
  actionsFor,
  departmentFor,
  levelLabel,
  levelOf,
  levelsFor,
  newRoleKey,
  peopleCount,
  Level,
} from "@/lib/workspaces";
import styles from "./roles.module.css";

const TASK_VIEWS = [
  { id: "board", label: "Доска" },
  { id: "table", label: "Таблица" },
  { id: "plan", label: "План" },
  { id: "calendar", label: "Календарь" },
] as const;

type Draft = {
  title: string;
  levels: Record<string, Level>;
  tasksView: string;
};

const NEW = "__new__";

function plural(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} человек`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} человека`;
  return `${n} человек`;
}

export default function RolesPage() {
  const [me, setMe] = useState<User | null>(null);
  const [config, setConfig] = useState<WorkspaceConfiguration | null>(null);
  const [options, setOptions] = useState<ModuleOption[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>({ title: "", levels: {}, tasksView: "board" });
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function load() {
    setError("");
    try {
      const [u, data, assignable] = await Promise.all([
        api<User>("/api/v1/auth/me"),
        api<{ configuration: WorkspaceConfiguration }>("/api/v1/workspaces/configuration"),
        api<{ modules: ModuleOption[] }>("/api/v1/users/assignable-modules"),
      ]);
      setMe(u);
      setConfig(data.configuration);
      setOptions(Array.isArray(assignable.modules) ? assignable.modules : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    document.title = "Рабочие места · WorldCashbox Офис";
  }, []);

  const labels = useMemo(() => {
    const map: Record<string, string> = {};
    for (const o of options) map[o.id] = o.label;
    return map;
  }, [options]);

  /** Sections offered by the plan, plus any the role already holds. */
  function sectionsFor(role: WorkspaceRole | null): string[] {
    const ids = options.map((o) => o.id);
    for (const id of Object.keys(role?.permissions ?? {})) if (!ids.includes(id)) ids.push(id);
    return ids;
  }

  function startEdit(role: WorkspaceRole | null) {
    setError("");
    setNotice("");
    setConfirmDelete(false);
    setEditing(role ? role.key : NEW);
    const levels = levelsFor(role, sectionsFor(role));
    if (!role && "board" in levels) levels.board = "work";
    setDraft({ title: role?.title ?? "", levels, tasksView: role?.defaults.tasks_view ?? "board" });
  }

  async function persist(roles: WorkspaceRole[], done: string) {
    if (!config) return;
    setBusy(true);
    setError("");
    try {
      const saved = await api<WorkspaceConfiguration>("/api/v1/workspaces/configuration", {
        method: "PUT",
        body: JSON.stringify({ version: config.version, roles, assignments: config.assignments }),
      });
      setConfig(saved);
      setEditing(null);
      setNotice(done);
      window.dispatchEvent(new Event("office:workspace-changed"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сохранить");
    } finally {
      setBusy(false);
    }
  }

  function onSave(e: FormEvent) {
    e.preventDefault();
    if (!config || !editing) return;
    const title = draft.title.trim();
    if (!title) {
      setError("Назовите рабочее место");
      return;
    }
    const existing = editing === NEW ? null : (config.roles.find((r) => r.key === editing) ?? null);
    const organization = existing?.organization ?? config.roles[0]?.organization ?? "";
    const permissions: Record<string, string[]> = {};
    for (const id of sectionsFor(existing)) {
      const level = draft.levels[id] ?? "none";
      const before = existing?.permissions[id] ?? [];
      // A section left as it was keeps its exact stored actions.
      const actions = existing && level === levelOf(before) ? before : actionsFor(id, level);
      if (actions.length) permissions[id] = actions;
    }
    if (Object.keys(permissions).length === 0) {
      setError("Откройте хотя бы один раздел");
      return;
    }
    const modules = sectionsFor(existing).filter((id) => id in permissions);
    const role: WorkspaceRole = {
      key: existing?.key ?? newRoleKey(),
      title,
      organization,
      full_access: false,
      permissions,
      organization_actions: existing?.organization_actions ?? [],
      defaults: {
        modules,
        home: "board" in permissions ? "/tasks" : (existing?.defaults.home ?? "/"),
        tasks_view: draft.tasksView,
        tasks_filter: existing?.defaults.tasks_filter ?? "self",
      },
    };
    const roles = existing
      ? config.roles.map((r) => (r.key === existing.key ? role : r))
      : [...config.roles, role];
    persist(roles, existing ? "Сохранено" : `Рабочее место «${title}» создано`);
  }

  function onDelete(role: WorkspaceRole) {
    if (!config) return;
    persist(
      config.roles.filter((r) => r.key !== role.key),
      `Рабочее место «${role.title}» удалено`,
    );
  }

  if (me && !isAdminRole(me.role)) {
    return (
      <Shell title="Рабочие места" userName={me.name} userModules={me.modules} userRole={me.role}>
        <div className="people">
          <div className="people-denied" role="status">
            <p className="people-denied__title">Только для администраторов</p>
            <p className="people-denied__text">
              Рабочие места настраивает администратор. Свои данные можно изменить в{" "}
              <Link href="/profile">профиле</Link>.
            </p>
          </div>
        </div>
      </Shell>
    );
  }

  const editingRole =
    editing && editing !== NEW ? (config?.roles.find((r) => r.key === editing) ?? null) : null;
  const hasTasks = (draft.levels.board ?? "none") !== "none";

  return (
    <Shell title="Рабочие места" userName={me?.name} userModules={me?.modules} userRole={me?.role}>
      <div className="people">
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <div className="people-notice" role="status">
            <p className="people-notice__text">{notice}</p>
            <button
              className="btn btn-ghost people-notice__dismiss"
              type="button"
              onClick={() => setNotice("")}
              aria-label="Закрыть уведомление"
            >
              Закрыть
            </button>
          </div>
        ) : null}

        <div className="people-toolbar">
          <Link className="btn" href="/users">
            К людям
          </Link>
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => (editing === NEW ? setEditing(null) : startEdit(null))}
            aria-expanded={editing === NEW}
            disabled={busy || !config}
          >
            {editing === NEW ? "Отмена" : "Новое рабочее место"}
          </button>
        </div>

        {editing === NEW ? (
          <RoleForm
            title="Новое рабочее место"
            draft={draft}
            setDraft={setDraft}
            sections={sectionsFor(null)}
            labels={labels}
            hasTasks={hasTasks}
            department={departmentFor(null)}
            busy={busy}
            onSubmit={onSave}
            onCancel={() => setEditing(null)}
          />
        ) : null}

        {loading ? <p className="empty-hint">Загружаем…</p> : null}

        {config ? (
          <ul className="people-list">
            {config.roles.map((role) => {
              const count = peopleCount(config, role.key);
              const open = editing === role.key;
              return (
                <li key={role.key} className={`people-card${open ? " is-editing" : ""}`}>
                  {open ? (
                    <RoleForm
                      title={role.title}
                      draft={draft}
                      setDraft={setDraft}
                      sections={sectionsFor(editingRole)}
                      labels={labels}
                      hasTasks={hasTasks}
                      department={departmentFor(role.key)}
                      busy={busy}
                      onSubmit={onSave}
                      onCancel={() => setEditing(null)}
                      onDelete={
                        count === 0
                          ? confirmDelete
                            ? () => onDelete(role)
                            : () => setConfirmDelete(true)
                          : undefined
                      }
                      deleteLabel={confirmDelete ? "Точно удалить" : "Удалить"}
                      deleteHint={
                        count > 0 ? `Назначено ${plural(count)}. Сначала уберите их с этого места.` : ""
                      }
                    />
                  ) : (
                    <div className={styles.row}>
                      <div className={styles.main}>
                        <div className="people-row__title-line">
                          <span className="people-row__name">{role.title}</span>
                          {role.full_access ? (
                            <span className="people-role people-role--admin">Полный доступ</span>
                          ) : null}
                        </div>
                        <p className="people-row__email">
                          {count > 0 ? plural(count) : "Никого не назначено"}
                        </p>
                        <ul className="people-chips" aria-label="Разделы">
                          {role.full_access ? (
                            <li className="people-chip">Все разделы организации</li>
                          ) : (
                            Object.entries(role.permissions).map(([id, actions]) => (
                              <li key={id} className="people-chip">
                                {labels[id] ?? id}: {levelLabel(id, levelOf(actions)).toLowerCase()}
                              </li>
                            ))
                          )}
                        </ul>
                      </div>
                      <div className="people-row__actions">
                        {role.full_access ? (
                          <span className={styles.locked}>Меняется только разработчиками</span>
                        ) : (
                          <button
                            className="btn"
                            type="button"
                            onClick={() => startEdit(role)}
                            disabled={busy}
                          >
                            Изменить
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </Shell>
  );
}

function RoleForm({
  title,
  draft,
  setDraft,
  sections,
  labels,
  hasTasks,
  department,
  busy,
  onSubmit,
  onCancel,
  onDelete,
  deleteLabel,
  deleteHint,
}: {
  title: string;
  draft: Draft;
  setDraft: (d: Draft) => void;
  sections: string[];
  labels: Record<string, string>;
  hasTasks: boolean;
  department: string;
  busy: boolean;
  onSubmit: (e: FormEvent) => void;
  onCancel: () => void;
  onDelete?: () => void;
  deleteLabel?: string;
  deleteHint?: string;
}) {
  const levels: Level[] = ["none", "read", "work", "full"];
  return (
    <form className="people-form people-form--inline" onSubmit={onSubmit}>
      <h2 className="people-form__title">{title}</h2>
      <label className="field">
        Название
        <input
          value={draft.title}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
          maxLength={100}
          required
        />
      </label>

      <fieldset className="people-modules">
        <legend>Разделы</legend>
        <div className={styles.sections}>
          {sections.map((id) => (
            <label key={id} className={styles.section}>
              <span>{labels[id] ?? id}</span>
              <select
                className="input"
                value={draft.levels[id] ?? "none"}
                onChange={(e) =>
                  setDraft({ ...draft, levels: { ...draft.levels, [id]: e.target.value as Level } })
                }
                disabled={busy}
              >
                {levels.map((level) => (
                  <option key={level} value={level}>
                    {levelLabel(id, level)}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </fieldset>

      {hasTasks ? (
        <>
          <label className="field">
            Как открываются задачи
            <select
              value={draft.tasksView}
              onChange={(e) => setDraft({ ...draft, tasksView: e.target.value })}
              disabled={busy}
            >
              {TASK_VIEWS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
          <p className="people-modules__hint">
            Задачи откроются на доске: {department}. Выбрать другой отдел для рабочего места пока нельзя.
          </p>
        </>
      ) : null}

      <div className="people-form__actions">
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? "Сохраняем…" : "Сохранить"}
        </button>
        <button className="btn" type="button" onClick={onCancel} disabled={busy}>
          Отмена
        </button>
        {onDelete ? (
          <button className="btn" type="button" onClick={onDelete} disabled={busy}>
            {deleteLabel}
          </button>
        ) : null}
      </div>
      {deleteHint ? <p className="people-modules__hint">{deleteHint}</p> : null}
    </form>
  );
}
