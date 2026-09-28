"use client";

import { FormEvent, useEffect, useId, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { AuthShell } from "@/components/AuthShell";

export default function SignupPage() {
  const errorId = useId();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [orgName, setOrgName] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api<{ signup_enabled?: boolean; signup_available?: boolean }>("/api/v1/auth/public-config")
      .then((c) => {
        if (!c.signup_enabled) {
          setEnabled(false);
          return;
        }
        setEnabled(c.signup_available !== false);
      })
      .catch(() => setEnabled(false));
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await api("/api/v1/signup", {
        method: "POST",
        body: JSON.stringify({
          email,
          password,
          org_name: orgName,
          first_name: firstName,
          last_name: lastName,
        }),
      });
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось зарегистрироваться");
    } finally {
      setLoading(false);
    }
  }

  if (enabled === false) {
    return (
      <AuthShell product="Office" line="Самостоятельная регистрация сейчас закрыта.">
        <div className="auth-shell__panel-head">
          <h1 className="auth-shell__title">Регистрация недоступна</h1>
          <p className="auth-shell__intro">
            Попробуйте позже или войдите, если аккаунт уже есть.
          </p>
        </div>
        <Link className="auth-shell__submit" href="/login">
          Войти
        </Link>
      </AuthShell>
    );
  }

  if (done) {
    return (
      <AuthShell product="Office" line="Почти готово: подтвердите адрес.">
        <div className="auth-shell__panel-head">
          <h1 className="auth-shell__title">Проверьте почту</h1>
          <p className="auth-shell__intro">
            На указанный адрес отправили ссылку для подтверждения. После перехода можно войти.
          </p>
        </div>
        <Link className="auth-shell__submit" href="/login">
          К входу
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell product="Office" line="Создайте организацию и аккаунт владельца.">
      <form onSubmit={onSubmit} aria-describedby={error ? errorId : undefined}>
        <div className="auth-shell__panel-head">
          <h1 className="auth-shell__title">Регистрация</h1>
          <p className="auth-shell__intro">Организация, email и пароль владельца</p>
        </div>

        <label className="auth-shell__field" htmlFor="signup-org">
          Организация
          <input
            id="signup-org"
            value={orgName}
            onChange={(e) => setOrgName(e.target.value)}
            required
            maxLength={255}
            autoComplete="organization"
          />
        </label>

        <label className="auth-shell__field" htmlFor="signup-email">
          Email
          <input
            id="signup-email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            type="email"
            required
            autoComplete="email"
          />
        </label>

        <div className="auth-shell__field-row">
          <label className="auth-shell__field" htmlFor="signup-first">
            Имя
            <input
              id="signup-first"
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              autoComplete="given-name"
            />
          </label>
          <label className="auth-shell__field" htmlFor="signup-last">
            Фамилия
            <input
              id="signup-last"
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              autoComplete="family-name"
            />
          </label>
        </div>

        <label className="auth-shell__field" htmlFor="signup-password">
          Пароль
          <span className="auth-shell__password">
            <input
              id="signup-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              type={showPassword ? "text" : "password"}
              required
              minLength={8}
              autoComplete="new-password"
            />
            <button
              type="button"
              className="auth-shell__reveal"
              onClick={() => setShowPassword((v) => !v)}
              aria-pressed={showPassword}
            >
              {showPassword ? "Скрыть" : "Показать"}
            </button>
          </span>
        </label>

        {error ? (
          <p id={errorId} className="auth-shell__error" role="alert">
            {error}
          </p>
        ) : null}

        <button className="auth-shell__submit" type="submit" disabled={loading || enabled === null}>
          {loading ? "Отправка…" : "Зарегистрироваться"}
        </button>

        <p className="auth-shell__links">
          Уже есть аккаунт? <Link href="/login">Войти</Link>
        </p>
      </form>
    </AuthShell>
  );
}
