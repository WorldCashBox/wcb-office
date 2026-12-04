"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { NotificationChannels } from "@/components/NotificationChannels";
import { NotificationSettings } from "@/components/NotificationSettings";
import { OfficeInterfaceSettings } from "@/components/OfficeInterfaceSettings";
import { Shell } from "@/components/Shell";
import { api, User } from "@/lib/api";
import { isAdminRole, roleLabel } from "@/lib/roles";

const MODULE_LABEL: Record<string, string> = {
  knowledge: "База",
  analytics: "Аналитика",
  mailings: "Рассылки",
  board: "Задачи",
  content: "Pulse",
  sites: "Sites",
  chat: "Чаты с сайта",
  deals: "Сделки",
};

/** Retired Office module ids — never show in profile chips. */
const RETIRED_MODULES = new Set(["site"]);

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
  if (isAdminRole(role)) return "admin";
  if (role === "manager" || role === "viewer") return role;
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
      phone.trim() !== (me.phone ?? ""));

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
                {roleLabel(me.role)}
              </span>
            </p>
            {me.modules?.filter((id) => !RETIRED_MODULES.has(id)).length ? (
              <ul className="profile__modules" aria-label="Доступные модули">
                {me.modules
                  .filter((id) => !RETIRED_MODULES.has(id))
                  .map((id) => (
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

        <p className="page-lead" style={{ marginBottom: "1rem" }}>
          Организация: <strong>{me.org_id || "—"}</strong>
          {" · "}
          <a href="/select-org">Сменить или создать</a>
        </p>

        <OfficeInterfaceSettings account={me} />

        <section className="profile__section" aria-labelledby="profile-mcp-title">
          <div className="profile__panel">
            <h2 id="profile-mcp-title" className="profile__panel-title">Подключения MCP</h2>
            <p className="profile__panel-lead">Доступ AI-приложений к клиентам и задачам.</p>
            <Link href="/profile/mcp">Управлять подключениями</Link>
          </div>
        </section>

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

        <NotificationSettings isAdmin={isAdminRole(me.role)} infraAccess={isAdminRole(me.role) && me.org_id === "wcb"} />
        <NotificationChannels />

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
