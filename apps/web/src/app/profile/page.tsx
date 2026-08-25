"use client";

import { FormEvent, useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { api, User } from "@/lib/api";

const ROLE_LABEL: Record<string, string> = {
  admin: "Админ",
  manager: "Менеджер",
  viewer: "Просмотр",
};

const MODULE_LABEL: Record<string, string> = {
  knowledge: "База",
  analytics: "Аналитика",
  board: "Доска",
  content: "Контент",
  site: "Сайт",
  chat: "Чаты с сайта",
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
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
  const [name, setName] = useState("");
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

  async function load() {
    setError("");
    try {
      const u = await api<User>("/api/v1/auth/me");
      setMe(u);
      setName(u.name);
      setPhone(u.phone ?? "");
      setPhoneExt(u.phone_ext ?? "");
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
    (name.trim() !== me.name ||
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
          name: name.trim(),
          phone: phone.trim(),
          phone_ext: phoneExt.trim(),
        }),
      });
      setMe(updated);
      setName(updated.name);
      setPhone(updated.phone ?? "");
      setPhoneExt(updated.phone_ext ?? "");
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
        <p className="page-lead">Загрузка профиля…</p>
      </Shell>
    );
  }

  if (!me) {
    return (
      <Shell>
        <div className="profile">
          <header className="profile__head">
            <h1 className="page-title">Профиль</h1>
          </header>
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
            {initials(me.name)}
          </span>
          <div className="profile__identity-text">
            <h1 className="page-title">{me.name}</h1>
            <p className="page-lead profile__meta">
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

        <section className="profile__section" aria-labelledby="profile-contacts-title">
          <form className="profile__panel" onSubmit={onSaveContacts}>
            <div className="profile__panel-head">
              <h2 id="profile-contacts-title" className="profile__panel-title">
                Контакты
              </h2>
              <p className="profile__panel-lead">Имя и телефоны в Office. Email меняет администратор.</p>
            </div>
            <div className="profile__grid">
              <label className="field">
                Имя
                <input
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setContactsNotice("");
                  }}
                  required
                  autoComplete="name"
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
                disabled={contactsBusy || !contactsDirty || !name.trim()}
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
              <p className="profile__panel-lead">
                Один пароль для Office, Hub и Канбана. Минимум 8 символов.
              </p>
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
