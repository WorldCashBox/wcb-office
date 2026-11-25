"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Shell } from "@/components/Shell";
import { PeopleInvitations } from "@/components/PeopleInvitations";
import { MessageDepartments } from "@/components/MessageDepartments";
import { api, User } from "@/lib/api";
import { isAdminRole } from "@/lib/roles";
import { WorkspaceChoices } from "@/components/WorkspaceChoices";
import type { WorkspaceConfiguration } from "@/lib/workspaces";

type ModuleOption = { id: string; label: string };

/** "all", "admin", or a workspace key. */
type PlaceFilter = string;
type UserCreateOut = User & { temporary_password?: string | null; invited?: boolean };

type Draft = {
  last_name: string;
  first_name: string;
  middle_name: string;
  email: string;
  phone: string;
  admin: boolean;
  modules: string[];
  password: string;
  workspace_roles: string[];
};

type Notice = {
  kind: "ok" | "password";
  text: string;
  password?: string;
  email?: string;
};

const emptyDraft = (modules: string[] = []): Draft => ({
  last_name: "",
  first_name: "",
  middle_name: "",
  email: "",
  phone: "",
  admin: false,
  modules,
  password: "",
  workspace_roles: [],
});

/** Retired Office module ids — never show or assign in People UI. */
const RETIRED_MODULES = new Set(["site"]);

function moduleLabel(id: string, options: ModuleOption[]): string {
  if (id === "sites") return options.find((m) => m.id === id)?.label ?? "Sites";
  return options.find((m) => m.id === id)?.label ?? id;
}

function visibleModules(modules: string[]): string[] {
  return modules.filter((id) => !RETIRED_MODULES.has(id));
}

function initials(name: string, lastName?: string, firstName?: string): string {
  const last = (lastName || "").trim();
  const first = (firstName || "").trim();
  if (last && first) return (last[0] + first[0]).toUpperCase();
  if (last || first) {
    const one = last || first;
    return one.slice(0, 2).toUpperCase();
  }
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function toggleModule(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

function AdminSwitch({ checked, forced, disabled, onChange }: {
  checked: boolean; forced: boolean; disabled: boolean; onChange: (value: boolean) => void;
}) {
  const on = checked || forced;
  return (
    <fieldset className="people-modules">
      <legend>Права</legend>
      <div className="people-modules__list">
        <label className={`people-mod${on ? " is-on" : ""}`}>
          <input
            type="checkbox"
            checked={on}
            disabled={disabled || forced}
            onChange={(e) => onChange(e.target.checked)}
          />
          Администратор
        </label>
      </div>
      <p className="people-modules__hint">
        {forced
          ? "Включено рабочим местом с полным доступом."
          : "Управляет людьми и настройками организации."}
      </p>
    </fieldset>
  );
}

export default function UsersPage() {
  const [me, setMe] = useState<User | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [moduleOptions, setModuleOptions] = useState<ModuleOption[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceConfiguration | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [inviteRevision, setInviteRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<Draft>(emptyDraft());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<Draft>(emptyDraft());
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState("");
  const [roleFilter, setRoleFilter] = useState<PlaceFilter>("all");
  const [copied, setCopied] = useState(false);
  const addFirstNameRef = useRef<HTMLInputElement>(null);
  const editFirstNameRef = useRef<HTMLInputElement>(null);

  async function load() {
    setError("");
    try {
      const [u, list, assignable, workspaceData] = await Promise.all([
        api<User>("/api/v1/auth/me"),
        api<User[]>("/api/v1/users"),
        api<{ modules: ModuleOption[] }>("/api/v1/users/assignable-modules"),
        api<{ configuration: WorkspaceConfiguration }>("/api/v1/workspaces/configuration"),
      ]);
      setMe(u);
      setWorkspaces(workspaceData.configuration);
      setUsers(list);
      const opts = (Array.isArray(assignable.modules) ? assignable.modules : []).filter(
        (m) => !RETIRED_MODULES.has(m.id),
      );
      setModuleOptions(opts);
      setDraft((prev) => ({
        ...prev,
        modules: prev.modules.filter(
          (id) => !RETIRED_MODULES.has(id) && opts.some((m) => m.id === id),
        ),
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка загрузки");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    document.title = "Люди · WorldCashbox Офис";
  }, []);

  useEffect(() => {
    if (adding) {
      requestAnimationFrame(() => addFirstNameRef.current?.focus());
    }
  }, [adding]);

  useEffect(() => {
    if (editingId) {
      requestAnimationFrame(() => editFirstNameRef.current?.focus());
    }
  }, [editingId]);

  const counts = useMemo(() => {
    const base: Record<string, number> = { all: users.length, admin: 0 };
    for (const r of workspaces?.roles ?? []) base[r.key] = 0;
    for (const u of users) {
      if (isAdminRole(u.role)) base.admin += 1;
      for (const key of workspaces?.assignments[u.id] ?? []) {
        if (key in base) base[key] += 1;
      }
    }
    return base;
  }, [users, workspaces]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter === "admin") {
        if (!isAdminRole(u.role)) return false;
      } else if (roleFilter !== "all" && !workspaces?.assignments[u.id]?.includes(roleFilter)) {
        return false;
      }
      if (!needle) return true;
      const phone = (u.phone || "").toLowerCase();
      return (
        u.name.toLowerCase().includes(needle) ||
        u.email.toLowerCase().includes(needle) ||
        phone.includes(needle)
      );
    });
  }, [users, q, roleFilter, workspaces]);

  const forcesAdmin = (keys: string[]) =>
    !!workspaces?.roles.some((r) => r.full_access && keys.includes(r.key));

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    if (workspaces && draft.workspace_roles.length === 0) {
      setError("Выберите хотя бы одно рабочее место");
      return;
    }
    setBusy(true);
    setError("");
    setNotice(null);
    try {
      const body: Record<string, unknown> = {
        last_name: draft.last_name.trim(),
        first_name: draft.first_name.trim(),
        middle_name: draft.middle_name.trim(),
        email: draft.email.trim(),
        phone: draft.phone.trim(),
        admin: draft.admin || forcesAdmin(draft.workspace_roles),
        workspace_roles: draft.workspace_roles,
      };
      if (draft.password.trim()) body.password = draft.password.trim();
      const created = await api<UserCreateOut>("/api/v1/users", {
        method: "POST",
        body: JSON.stringify(body),
      });
      setDraft(emptyDraft());
      window.dispatchEvent(new Event("office:workspace-changed"));
      setAdding(false);
      if (created.invited) {
        setInviteRevision((revision) => revision + 1);
        setNotice({
          kind: "ok",
          text: `Приглашение отправлено на ${created.email}. Статус можно проверить в разделе «Приглашения». Рабочие места можно настроить после принятия.`,
        });
        return;
      }
      if (created.temporary_password) {
        setNotice({
          kind: "password",
          text: "Пользователь создан. Передайте временный пароль лично.",
          password: created.temporary_password,
          email: created.email,
        });
      } else {
        setNotice({ kind: "ok", text: `Создан ${created.email}` });
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось создать");
    } finally {
      setBusy(false);
    }
  }

  function startEdit(u: User) {
    setAdding(false);
    setEditingId(u.id);
    setEditDraft({
      last_name: u.last_name || "",
      first_name: u.first_name || "",
      middle_name: u.middle_name || "",
      email: u.email,
      phone: u.phone || "",
      admin: isAdminRole(u.role),
      modules: visibleModules(u.modules).filter((id) =>
        moduleOptions.some((m) => m.id === id),
      ),
      password: "",
      workspace_roles: workspaces?.assignments[u.id] || [],
    });
    setNotice(null);
  }

  function cancelEdit() {
    setEditingId(null);
  }

  async function saveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingId) return;
    const roleLockedEdit = users.find((x) => x.id === editingId)?.role === "integrator";
    setBusy(true);
    setError("");
    setNotice(null);
    try {
      const body: Record<string, unknown> = {
        last_name: editDraft.last_name.trim(),
        first_name: editDraft.first_name.trim(),
        middle_name: editDraft.middle_name.trim(),
        phone: editDraft.phone.trim(),
        workspace_roles: editDraft.workspace_roles,
      };
      // Integrator is ops-only: its level is never recomputed.
      if (!roleLockedEdit) {
        body.admin = editDraft.admin || forcesAdmin(editDraft.workspace_roles);
      }
      if (editDraft.password.trim()) body.password = editDraft.password.trim();
      await api<User>(`/api/v1/users/${editingId}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      setEditingId(null);
      setNotice({ kind: "ok", text: "Сохранено" });
      window.dispatchEvent(new Event("office:workspace-changed"));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить");
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword(u: User) {
    if (!confirm(`Сбросить пароль для ${u.email}?`)) return;
    setBusy(true);
    setError("");
    try {
      const res = await api<UserCreateOut>(`/api/v1/users/${u.id}/reset-password`, {
        method: "POST",
      });
      setNotice({
        kind: "password",
        text: "Пароль сброшен. Передайте новый пароль лично.",
        password: res.temporary_password || undefined,
        email: u.email,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сбросить пароль");
    } finally {
      setBusy(false);
    }
  }

  async function removeUser(u: User) {
    if (!confirm(`Удалить пользователя ${u.email}?`)) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/v1/users/${u.id}`, { method: "DELETE" });
      setNotice({ kind: "ok", text: `Удалён ${u.email}` });
      if (editingId === u.id) setEditingId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось удалить");
    } finally {
      setBusy(false);
    }
  }

  async function copyPassword(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Не удалось скопировать пароль");
    }
  }

  if (me && !isAdminRole(me.role)) {
    return (
      <Shell userName={me.name} userModules={me.modules} userRole={me.role}>
        <div className="people">
          <div className="people-denied" role="status">
            <p className="people-denied__title">Только для администраторов</p>
            <p className="people-denied__text">
              Управление доступами доступно роли «Админ». Свои имя, телефон и пароль можно
              изменить в <Link href="/profile">профиле</Link>.
            </p>
          </div>
        </div>
      </Shell>
    );
  }

  return (
    <Shell userName={me?.name} userModules={me?.modules} userRole={me?.role}>
      <div className="people">
        {me && <MessageDepartments key={me.org_id + ":" + me.id} me={me} />}
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}

        {notice ? (
          <div
            className={`people-notice${notice.kind === "password" ? " people-notice--password" : ""}`}
            role="status"
          >
            <p className="people-notice__text">{notice.text}</p>
            {notice.kind === "password" && notice.password ? (
              <div className="people-notice__secret">
                {notice.email ? (
                  <span className="people-notice__email">{notice.email}</span>
                ) : null}
                <code className="people-notice__code">{notice.password}</code>
                <button
                  className="btn"
                  type="button"
                  onClick={() => copyPassword(notice.password!)}
                >
                  {copied ? "Скопировано" : "Копировать"}
                </button>
              </div>
            ) : null}
            <button
              className="btn btn-ghost people-notice__dismiss"
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Закрыть уведомление"
            >
              Закрыть
            </button>
          </div>
        ) : null}

        <div className="people-toolbar">
          <label className="visually-hidden" htmlFor="people-q">
            Поиск по имени или email
          </label>
          <input
            id="people-q"
            className="input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Имя, email или телефон…"
            autoComplete="off"
          />
          <Link className="btn" href="/roles">
            Рабочие места
          </Link>
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => {
              setAdding((v) => !v);
              setEditingId(null);
              setError("");
            }}
            aria-expanded={adding}
            disabled={busy}
          >
            {adding ? "Отмена" : "Добавить"}
          </button>
        </div>

        {adding ? (
          <form className="people-form" onSubmit={onCreate}>
            <h2 className="people-form__title">Новый человек</h2>
            <div className="people-form__grid">
              <label className="field">
                Фамилия
                <input
                  value={draft.last_name}
                  onChange={(e) => setDraft({ ...draft, last_name: e.target.value })}
                  autoComplete="family-name"
                />
              </label>
              <label className="field">
                Имя
                <input
                  ref={addFirstNameRef}
                  value={draft.first_name}
                  onChange={(e) => setDraft({ ...draft, first_name: e.target.value })}
                  required
                  autoComplete="given-name"
                />
              </label>
              <label className="field">
                Отчество
                <input
                  value={draft.middle_name}
                  onChange={(e) => setDraft({ ...draft, middle_name: e.target.value })}
                  autoComplete="additional-name"
                />
              </label>
              <label className="field">
                Email
                <input
                  type="email"
                  value={draft.email}
                  onChange={(e) => setDraft({ ...draft, email: e.target.value })}
                  required
                  autoComplete="email"
                />
              </label>
              <label className="field">
                Телефон
                <input
                  type="tel"
                  value={draft.phone}
                  onChange={(e) => setDraft({ ...draft, phone: e.target.value })}
                  placeholder="+7…"
                  autoComplete="tel"
                />
              </label>
              <label className="field">
                Пароль
                <input
                  type="text"
                  value={draft.password}
                  onChange={(e) => setDraft({ ...draft, password: e.target.value })}
                  placeholder="Оставьте пустым для временного пароля"
                  autoComplete="new-password"
                />
              </label>
            </div>
            {workspaces && <WorkspaceChoices roles={workspaces.roles} selected={draft.workspace_roles} disabled={busy}
              onChange={workspace_roles => setDraft({ ...draft, workspace_roles })} />}
            <AdminSwitch checked={draft.admin} forced={forcesAdmin(draft.workspace_roles)} disabled={busy}
              onChange={(admin) => setDraft({ ...draft, admin })} />
            <div className="people-form__actions">
              <button className="btn btn-primary" type="submit" disabled={busy}>
                {busy ? "Создаём…" : "Создать"}
              </button>
              <button
                className="btn"
                type="button"
                onClick={() => setAdding(false)}
                disabled={busy}
              >
                Отмена
              </button>
            </div>
          </form>
        ) : null}

        {me && <PeopleInvitations revision={inviteRevision} />}

        <div className="people-segs" role="group" aria-label="Фильтр по рабочему месту">
          {[
            { id: "all", label: "Все" },
            { id: "admin", label: "Админы" },
            ...(workspaces?.roles ?? []).map((r) => ({ id: r.key, label: r.title })),
          ].map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={roleFilter === id}
              className={`people-seg${roleFilter === id ? " is-active" : ""}`}
              onClick={() => setRoleFilter(id)}
            >
              {label}
              <span className="people-seg__n">{counts[id] ?? 0}</span>
            </button>
          ))}
        </div>

        {loading ? <p className="empty-hint">Загружаем…</p> : null}

        {!loading && users.length === 0 ? (
          <div className="people-empty">
            <p className="people-empty__title">Пока никого нет</p>
            <p className="people-empty__text">Добавьте первого человека с доступом в Office.</p>
            <button
              className="btn btn-primary"
              type="button"
              onClick={() => setAdding(true)}
            >
              Добавить
            </button>
          </div>
        ) : null}

        {!loading && users.length > 0 && filtered.length === 0 ? (
          <p className="empty-hint">Никого не нашли по этому фильтру.</p>
        ) : null}

        {filtered.length > 0 ? (
          <ul className="people-list">
            {filtered.map((u) => {
              const isMe = u.id === me?.id;
              const editing = editingId === u.id;
              const roleLocked = u.role === "integrator";
              const roleTone = isAdminRole(u.role) ? "admin" : "manager";

              return (
                <li key={u.id} className={`people-card${editing ? " is-editing" : ""}`}>
                  {editing ? (
                    <form className="people-form people-form--inline" onSubmit={saveEdit}>
                      <div className="people-form__grid">
                        <label className="field">
                          Фамилия
                          <input
                            value={editDraft.last_name}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, last_name: e.target.value })
                            }
                            autoComplete="family-name"
                          />
                        </label>
                        <label className="field">
                          Имя
                          <input
                            ref={editFirstNameRef}
                            value={editDraft.first_name}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, first_name: e.target.value })
                            }
                            required
                            autoComplete="given-name"
                          />
                        </label>
                        <label className="field">
                          Отчество
                          <input
                            value={editDraft.middle_name}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, middle_name: e.target.value })
                            }
                            autoComplete="additional-name"
                          />
                        </label>
                        <label className="field">
                          Email
                          <input value={editDraft.email} disabled readOnly />
                        </label>
                        <label className="field">
                          Телефон
                          <input
                            type="tel"
                            value={editDraft.phone}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, phone: e.target.value })
                            }
                            placeholder="+7…"
                            autoComplete="tel"
                          />
                        </label>
                        <label className="field">
                          Новый пароль
                          <input
                            type="text"
                            value={editDraft.password}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, password: e.target.value })
                            }
                            placeholder="не менять"
                            autoComplete="new-password"
                          />
                        </label>
                      </div>
                      {workspaces && <WorkspaceChoices roles={workspaces.roles} selected={editDraft.workspace_roles} disabled={busy}
                        onChange={workspace_roles => setEditDraft({ ...editDraft, workspace_roles })} />}
                      <AdminSwitch checked={editDraft.admin} forced={forcesAdmin(editDraft.workspace_roles)}
                        disabled={busy || isMe || roleLocked}
                        onChange={(admin) => setEditDraft({ ...editDraft, admin })} />
                      <div className="people-form__actions">
                        <button className="btn btn-primary" type="submit" disabled={busy}>
                          {busy ? "Сохраняем…" : "Сохранить"}
                        </button>
                        <button
                          className="btn"
                          type="button"
                          onClick={cancelEdit}
                          disabled={busy}
                        >
                          Отмена
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="people-row">
                      <span className={`people-avatar people-avatar--${roleTone}`} aria-hidden="true">
                        {initials(u.name, u.last_name, u.first_name)}
                      </span>
                      <div className="people-row__main">
                        <div className="people-row__title-line">
                          <span className="people-row__name">{u.name}</span>
                          {isMe ? <span className="people-you">вы</span> : null}
                          {isAdminRole(u.role) ? (
                            <span className="people-role people-role--admin">
                              {u.role === "integrator" ? "Интегратор" : "Админ"}
                            </span>
                          ) : null}
                        </div>
                        <p className="people-row__email">{u.email}</p>
                        {u.phone ? (
                          <p className="people-row__phone">
                            <a className="people-row__tel" href={`tel:${u.phone.replace(/\s/g, "")}`}>
                              {u.phone}
                            </a>
                          </p>
                        ) : null}
                        <ul className="people-chips" aria-label="Рабочие места">
                          {(workspaces?.roles.filter((r) => workspaces.assignments[u.id]?.includes(r.key)) ?? []).map((r) => (
                            <li key={r.key} className="people-chip">{r.title}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="people-row__actions">
                        <button
                          className="btn"
                          type="button"
                          onClick={() => startEdit(u)}
                          disabled={busy}
                        >
                          Изменить
                        </button>
                        <button
                          className="btn"
                          type="button"
                          onClick={() => resetPassword(u)}
                          disabled={busy}
                        >
                          Пароль
                        </button>
                        <button
                          className="btn btn-danger"
                          type="button"
                          onClick={() => removeUser(u)}
                          disabled={busy || isMe}
                          title={isMe ? "Нельзя удалить себя" : undefined}
                        >
                          Удалить
                        </button>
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
