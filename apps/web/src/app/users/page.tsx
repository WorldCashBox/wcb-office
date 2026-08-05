"use client";

import { FormEvent, useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { api, User } from "@/lib/api";

const MODULE_OPTIONS = [
  { id: "knowledge", label: "База" },
  { id: "analytics", label: "Аналитика" },
  { id: "board", label: "Доска" },
  { id: "content", label: "Контент" },
  { id: "site", label: "Сайт" },
] as const;

const ROLE_OPTIONS = [
  { id: "admin", label: "Админ" },
  { id: "manager", label: "Менеджер" },
  { id: "viewer", label: "Просмотр" },
] as const;

type UserCreateOut = User & { temporary_password?: string | null };

type Draft = {
  name: string;
  email: string;
  role: string;
  modules: string[];
  password: string;
};

const emptyDraft = (): Draft => ({
  name: "",
  email: "",
  role: "manager",
  modules: ["knowledge"],
  password: "",
});

export default function UsersPage() {
  const [me, setMe] = useState<User | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<Draft>(emptyDraft);
  const [busy, setBusy] = useState(false);

  async function load() {
    setError("");
    try {
      const [u, list] = await Promise.all([
        api<User>("/api/v1/auth/me"),
        api<User[]>("/api/v1/users"),
      ]);
      setMe(u);
      setUsers(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка загрузки");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  function toggleModule(list: string[], id: string): string[] {
    return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
  }

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body: Record<string, unknown> = {
        name: draft.name.trim(),
        email: draft.email.trim(),
        role: draft.role,
        modules: draft.modules,
      };
      if (draft.password.trim()) body.password = draft.password.trim();
      const created = await api<UserCreateOut>("/api/v1/users", {
        method: "POST",
        body: JSON.stringify(body),
      });
      setDraft(emptyDraft());
      if (created.temporary_password) {
        setNotice(`Создан ${created.email}. Временный пароль: ${created.temporary_password}`);
      } else {
        setNotice(`Создан ${created.email}`);
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось создать");
    } finally {
      setBusy(false);
    }
  }

  function startEdit(u: User) {
    setEditingId(u.id);
    setEditDraft({
      name: u.name,
      email: u.email,
      role: u.role,
      modules: [...u.modules],
      password: "",
    });
    setNotice("");
  }

  async function saveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingId) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body: Record<string, unknown> = {
        name: editDraft.name.trim(),
        role: editDraft.role,
        modules: editDraft.modules,
      };
      if (editDraft.password.trim()) body.password = editDraft.password.trim();
      await api<User>(`/api/v1/users/${editingId}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      setEditingId(null);
      setNotice("Сохранено");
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
      setNotice(`Новый пароль для ${u.email}: ${res.temporary_password}`);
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
      setNotice(`Удалён ${u.email}`);
      if (editingId === u.id) setEditingId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось удалить");
    } finally {
      setBusy(false);
    }
  }

  if (me && me.role !== "admin") {
    return (
      <Shell userName={me.name} userModules={me.modules} userRole={me.role}>
        <p className="error">Доступ только для администраторов.</p>
      </Shell>
    );
  }

  return (
    <Shell userName={me?.name} userModules={me?.modules} userRole={me?.role}>
      <header className="dash-head">
        <h1 className="page-title">Пользователи</h1>
        <p className="page-lead">Роли и модули единого входа Office SSO.</p>
      </header>

      {error ? <p className="error">{error}</p> : null}
      {notice ? <p className="empty-hint">{notice}</p> : null}
      {loading ? <p className="empty-hint">Загружаем…</p> : null}

      <section className="dash-section" aria-labelledby="users-create">
        <h2 id="users-create" className="section-title">
          Новый пользователь
        </h2>
        <form className="users-form" onSubmit={onCreate}>
          <label className="users-field">
            Имя
            <input
              className="input"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              required
            />
          </label>
          <label className="users-field">
            Email
            <input
              className="input"
              type="email"
              value={draft.email}
              onChange={(e) => setDraft({ ...draft, email: e.target.value })}
              required
            />
          </label>
          <label className="users-field">
            Роль
            <select
              className="input"
              value={draft.role}
              onChange={(e) => setDraft({ ...draft, role: e.target.value })}
            >
              {ROLE_OPTIONS.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <label className="users-field">
            Пароль (пусто = сгенерировать)
            <input
              className="input"
              type="text"
              value={draft.password}
              onChange={(e) => setDraft({ ...draft, password: e.target.value })}
              autoComplete="new-password"
            />
          </label>
          <fieldset className="users-modules">
            <legend>Модули</legend>
            {MODULE_OPTIONS.map((m) => (
              <label key={m.id} className="users-check">
                <input
                  type="checkbox"
                  checked={draft.modules.includes(m.id)}
                  onChange={() =>
                    setDraft({ ...draft, modules: toggleModule(draft.modules, m.id) })
                  }
                />
                {m.label}
              </label>
            ))}
          </fieldset>
          <button className="btn btn-primary" type="submit" disabled={busy}>
            Создать
          </button>
        </form>
      </section>

      <section className="dash-section" aria-labelledby="users-list">
        <h2 id="users-list" className="section-title">
          Команда
        </h2>
        <ul className="dash-list">
          {users.map((u) => (
            <li key={u.id}>
              {editingId === u.id ? (
                <form className="users-form users-form--edit" onSubmit={saveEdit}>
                  <label className="users-field">
                    Имя
                    <input
                      className="input"
                      value={editDraft.name}
                      onChange={(e) => setEditDraft({ ...editDraft, name: e.target.value })}
                      required
                    />
                  </label>
                  <p className="empty-hint">{editDraft.email}</p>
                  <label className="users-field">
                    Роль
                    <select
                      className="input"
                      value={editDraft.role}
                      onChange={(e) => setEditDraft({ ...editDraft, role: e.target.value })}
                    >
                      {ROLE_OPTIONS.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="users-field">
                    Новый пароль (опционально)
                    <input
                      className="input"
                      type="text"
                      value={editDraft.password}
                      onChange={(e) => setEditDraft({ ...editDraft, password: e.target.value })}
                      autoComplete="new-password"
                    />
                  </label>
                  <fieldset className="users-modules">
                    <legend>Модули</legend>
                    {MODULE_OPTIONS.map((m) => (
                      <label key={m.id} className="users-check">
                        <input
                          type="checkbox"
                          checked={editDraft.modules.includes(m.id)}
                          onChange={() =>
                            setEditDraft({
                              ...editDraft,
                              modules: toggleModule(editDraft.modules, m.id),
                            })
                          }
                        />
                        {m.label}
                      </label>
                    ))}
                  </fieldset>
                  <div className="users-actions">
                    <button className="btn btn-primary" type="submit" disabled={busy}>
                      Сохранить
                    </button>
                    <button
                      className="btn"
                      type="button"
                      onClick={() => setEditingId(null)}
                      disabled={busy}
                    >
                      Отмена
                    </button>
                  </div>
                </form>
              ) : (
                <div className="dash-row users-row">
                  <span className="dash-row__main">
                    <span className="dash-row__title">
                      {u.name}{" "}
                      <span className="users-role">{u.role}</span>
                    </span>
                    <span className="dash-row__desc">
                      {u.email} · {u.modules.join(", ") || "нет модулей"}
                    </span>
                  </span>
                  <span className="users-actions">
                    <button className="btn" type="button" onClick={() => startEdit(u)} disabled={busy}>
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
                      disabled={busy || u.id === me?.id}
                    >
                      Удалить
                    </button>
                  </span>
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>
    </Shell>
  );
}
