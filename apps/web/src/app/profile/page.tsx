"use client";

import { FormEvent, useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { api, User } from "@/lib/api";

const ROLE_LABEL: Record<string, string> = {
  admin: "Админ",
  manager: "Менеджер",
  viewer: "Просмотр",
  owner: "Владелец",
};

type OrgRow = {
  id: string;
  name: string;
  slug: string | null;
  role: string;
  is_current: boolean;
};

function OrganizationsPanel({ onSwitched }: { onSwitched: (u: User) => void }) {
  const [orgs, setOrgs] = useState<OrgRow[]>([]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function loadOrgs() {
    try {
      const rows = await api<OrgRow[]>("/api/v1/organizations");
      setOrgs(rows);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить организации");
    }
  }

  useEffect(() => {
    loadOrgs();
  }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const res = await api<{ user: User }>("/api/v1/organizations", {
        method: "POST",
        body: JSON.stringify({ name: name.trim() }),
      });
      setName("");
      setNotice("Организация создана");
      onSwitched(res.user);
      await loadOrgs();
      window.location.assign("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось создать организацию");
    } finally {
      setBusy(false);
    }
  }

  async function onSwitch(orgId: string) {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const res = await api<{ user: User }>(`/api/v1/organizations/${orgId}/switch`, {
        method: "POST",
      });
      onSwitched(res.user);
      await loadOrgs();
      window.location.assign("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось переключить организацию");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="profile__section" aria-labelledby="profile-orgs-title">
      <div className="profile__panel">
        <div className="profile__panel-head">
          <h2 id="profile-orgs-title" className="profile__panel-title">
            Организации
          </h2>
        </div>
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? <p className="empty-hint">{notice}</p> : null}
        <ul className="profile__org-list" style={{ listStyle: "none", padding: 0, margin: "0 0 1rem" }}>
          {orgs.map((o) => (
            <li
              key={o.id}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "0.75rem",
                marginBottom: "0.5rem",
              }}
            >
              <span>
                <strong>{o.name}</strong>
                {o.slug ? ` · ${o.slug}` : ""}
                {o.is_current ? " · текущая" : ""}
                {` · ${ROLE_LABEL[o.role] ?? o.role}`}
              </span>
              {!o.is_current ? (
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={() => onSwitch(o.id)}
                >
                  Переключить
                </button>
              ) : null}
            </li>
          ))}
          {!orgs.length ? <li className="empty-hint">Пока нет memberships</li> : null}
        </ul>
        <form onSubmit={onCreate} style={{ display: "grid", gap: "0.75rem" }}>
          <label className="field">
            Новая организация
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              maxLength={255}
              disabled={busy}
              placeholder="Название команды"
            />
          </label>
          <button className="btn btn-primary" type="submit" disabled={busy || !name.trim()}>
            {busy ? "Создание…" : "Создать организацию"}
          </button>
        </form>
      </div>
    </section>
  );
}

const MODULE_LABEL: Record<string, string> = {
  knowledge: "База",
  analytics: "Аналитика",
  board: "Задачи",
  content: "Контент",
  site: "Сайт",
  chat: "Чаты с сайта",
};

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

function roleClass(role: string): string {
  if (role === "admin" || role === "manager" || role === "viewer") return role;
  return "viewer";
}

function formatApiError(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  const msg = err.message;
  if (msg.includes("current_password")) return "Укажите текущий пароль";
  if (msg === "Неверный текущий пароль") return msg;
  return msg || fallback;
}

export default function ProfilePage() {
  const [me, setMe] = useState<User | null>(null);
  const [lastName, setLastName] = useState("");
  const [firstName, setFirstName] = useState("");
  const [middleName, setMiddleName] = useState("");
  const [phone, setPhone] = useState("");
  const [phoneExt, setPhoneExt] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [loading, setLoading] = useState(true);
  const [contactsBusy, setContactsBusy] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [error, setError] = useState("");
  const [contactsNotice, setContactsNotice] = useState("");
  const [passwordNotice, setPasswordNotice] = useState("");

  function applyUser(u: User) {
    setMe(u);
    setLastName(u.last_name ?? "");
    setFirstName(u.first_name ?? "");
    setMiddleName(u.middle_name ?? "");
    setPhone(u.phone ?? "");
    setPhoneExt(u.phone_ext ?? "");
  }

  async function load() {
    setError("");
    try {
      const u = await api<User>("/api/v1/auth/me");
      applyUser(u);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить профиль");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    document.title = "Профиль · WorldCashbox Офис";
  }, []);

  const contactsDirty =
    !!me &&
    (lastName.trim() !== (me.last_name ?? "") ||
      firstName.trim() !== (me.first_name ?? "") ||
      middleName.trim() !== (me.middle_name ?? "") ||
      phone.trim() !== (me.phone ?? "") ||
      phoneExt.trim() !== (me.phone_ext ?? ""));

  async function onSaveContacts(e: FormEvent) {
    e.preventDefault();
    if (!me || !contactsDirty) return;
    setError("");
    setContactsNotice("");
    setContactsBusy(true);
    try {
      const updated = await api<User>("/api/v1/auth/me", {
        method: "PATCH",
        body: JSON.stringify({
          last_name: lastName.trim(),
          first_name: firstName.trim(),
          middle_name: middleName.trim(),
          phone: phone.trim(),
          phone_ext: phoneExt.trim(),
        }),
      });
      applyUser(updated);
      setContactsNotice("Контакты сохранены");
    } catch (err) {
      setError(formatApiError(err, "Не удалось сохранить контакты"));
    } finally {
      setContactsBusy(false);
    }
  }

  async function onChangePassword(e: FormEvent) {
    e.preventDefault();
    setError("");
    setPasswordNotice("");
    if (password.length < 8) {
      setError("Новый пароль — минимум 8 символов");
      return;
    }
    if (password !== password2) {
      setError("Пароли не совпадают");
      return;
    }
    setPasswordBusy(true);
    try {
      await api<User>("/api/v1/auth/me", {
        method: "PATCH",
        body: JSON.stringify({
          current_password: currentPassword,
          password,
        }),
      });
      setCurrentPassword("");
      setPassword("");
      setPassword2("");
      setPasswordNotice("Пароль обновлён");
    } catch (err) {
      setError(formatApiError(err, "Не удалось сменить пароль"));
    } finally {
      setPasswordBusy(false);
    }
  }

  if (loading) {
    return (
      <Shell>
        <p className="empty-hint">Загрузка профиля…</p>
      </Shell>
    );
  }

  if (!me) {
    return (
      <Shell>
        <div className="profile">
          <p className="error" role="alert">
            {error || "Не удалось загрузить профиль"}
          </p>
        </div>
      </Shell>
    );
  }

  const role = roleClass(me.role);

  return (
    <Shell userName={me.name} userModules={me.modules} userRole={me.role}>
      <div className="profile">
        <header className="profile__identity">
          <span
            className={`people-avatar people-avatar--${role} profile__avatar`}
            aria-hidden
          >
            {initials(me.name, me.last_name, me.first_name)}
          </span>
          <div className="profile__identity-text">
            <p className="profile__name">{me.name}</p>
            <p className="profile__meta">
              <span>{me.email}</span>
              <span className="profile__meta-sep" aria-hidden>
                ·
              </span>
              <span className={`profile__role profile__role--${role}`}>
                {ROLE_LABEL[me.role] ?? me.role}
              </span>
            </p>
            {me.modules?.length ? (
              <ul className="profile__modules" aria-label="Доступные модули">
                {me.modules.map((id) => (
                  <li key={id} className="profile__mod">
                    {MODULE_LABEL[id] ?? id}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </header>

        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}

        <OrganizationsPanel onSwitched={applyUser} />

        <section className="profile__section" aria-labelledby="profile-contacts-title">
          <form className="profile__panel" onSubmit={onSaveContacts}>
            <div className="profile__panel-head">
              <h2 id="profile-contacts-title" className="profile__panel-title">
                Контакты
              </h2>
            </div>
            <div className="profile__grid">
              <label className="field">
                Фамилия
                <input
                  value={lastName}
                  onChange={(e) => {
                    setLastName(e.target.value);
                    setContactsNotice("");
                  }}
                  autoComplete="family-name"
                  disabled={contactsBusy}
                />
              </label>
              <label className="field">
                Имя
                <input
                  value={firstName}
                  onChange={(e) => {
                    setFirstName(e.target.value);
                    setContactsNotice("");
                  }}
                  required
                  autoComplete="given-name"
                  disabled={contactsBusy}
                />
              </label>
              <label className="field">
                Отчество
                <input
                  value={middleName}
                  onChange={(e) => {
                    setMiddleName(e.target.value);
                    setContactsNotice("");
                  }}
                  autoComplete="additional-name"
                  disabled={contactsBusy}
                />
              </label>
              <label className="field">
                Email
                <input value={me.email} type="email" disabled readOnly autoComplete="username" />
              </label>
              <label className="field">
                Телефон
                <input
                  value={phone}
                  onChange={(e) => {
                    setPhone(e.target.value);
                    setContactsNotice("");
                  }}
                  type="tel"
                  autoComplete="tel"
                  disabled={contactsBusy}
                />
              </label>
              <label className="field">
                Добавочный
                <input
                  value={phoneExt}
                  onChange={(e) => {
                    setPhoneExt(e.target.value);
                    setContactsNotice("");
                  }}
                  inputMode="numeric"
                  disabled={contactsBusy}
                />
              </label>
            </div>
            <div className="profile__actions">
              <button
                className="btn btn-primary"
                type="submit"
                disabled={contactsBusy || !contactsDirty || !firstName.trim()}
              >
                {contactsBusy ? "Сохранение…" : "Сохранить контакты"}
              </button>
              {contactsNotice ? (
                <p className="profile__ok" role="status">
                  {contactsNotice}
                </p>
              ) : null}
            </div>
          </form>
        </section>

        <section className="profile__section" aria-labelledby="profile-password-title">
          <form className="profile__panel" onSubmit={onChangePassword}>
            <div className="profile__panel-head">
              <h2 id="profile-password-title" className="profile__panel-title">
                Пароль
              </h2>
            </div>
            <div className="profile__grid profile__grid--password">
              <label className="field">
                Текущий пароль
                <input
                  value={currentPassword}
                  onChange={(e) => {
                    setCurrentPassword(e.target.value);
                    setPasswordNotice("");
                  }}
                  type="password"
                  required
                  autoComplete="current-password"
                  disabled={passwordBusy}
                />
              </label>
              <label className="field">
                Новый пароль
                <input
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setPasswordNotice("");
                  }}
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  disabled={passwordBusy}
                />
              </label>
              <label className="field">
                Ещё раз
                <input
                  value={password2}
                  onChange={(e) => {
                    setPassword2(e.target.value);
                    setPasswordNotice("");
                  }}
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  disabled={passwordBusy}
                />
              </label>
            </div>
            <div className="profile__actions">
              <button
                className="btn btn-primary"
                type="submit"
                disabled={passwordBusy || !currentPassword || !password || !password2}
              >
                {passwordBusy ? "Обновление…" : "Сменить пароль"}
              </button>
              {passwordNotice ? (
                <p className="profile__ok" role="status">
                  {passwordNotice}
                </p>
              ) : null}
            </div>
          </form>
        </section>
      </div>
    </Shell>
  );
}
