"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { BrandLockup } from "@/components/BrandLockup";
import { ThemeToggle } from "@/components/ThemeToggle";

export default function SignupPage() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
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
      <div className="login-page">
        <div className="login-theme">
          <ThemeToggle />
        </div>
        <div className="login-card">
          <BrandLockup href={null} showOfficeBadge />
          <h1>Регистрация недоступна</h1>
          <p className="page-lead">
            Самостоятельная регистрация закрыта или временно недоступна. Попробуйте позже или войдите, если аккаунт уже есть.
          </p>
          <Link className="btn btn-primary" href="/login" style={{ width: "100%", textAlign: "center" }}>
            Войти
          </Link>
        </div>
      </div>
    );
  }

  if (done) {
    return (
      <div className="login-page">
        <div className="login-theme">
          <ThemeToggle />
        </div>
        <div className="login-card">
          <BrandLockup href={null} showOfficeBadge />
          <h1>Проверьте почту</h1>
          <p className="page-lead">
            Если адрес ещё не занят, мы отправили ссылку для подтверждения. Затем можно войти.
          </p>
          <Link className="btn btn-primary" href="/login" style={{ width: "100%", textAlign: "center" }}>
            К входу
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="login-page">
      <div className="login-theme">
        <ThemeToggle />
      </div>
      <form className="login-card" onSubmit={onSubmit}>
        <BrandLockup href={null} showOfficeBadge />
        <h1>Регистрация</h1>
        <p className="page-lead">Создайте организацию и аккаунт владельца.</p>
        <label className="field">
          Организация
          <input value={orgName} onChange={(e) => setOrgName(e.target.value)} required maxLength={255} />
        </label>
        <label className="field">
          Email
          <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" required autoComplete="email" />
        </label>
        <label className="field">
          Имя
          <input value={firstName} onChange={(e) => setFirstName(e.target.value)} autoComplete="given-name" />
        </label>
        <label className="field">
          Фамилия
          <input value={lastName} onChange={(e) => setLastName(e.target.value)} autoComplete="family-name" />
        </label>
        <label className="field">
          Пароль
          <input
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
          />
        </label>
        {error ? <p className="error">{error}</p> : null}
        <button className="btn btn-primary" type="submit" disabled={loading || enabled === null} style={{ width: "100%" }}>
          {loading ? "Отправка…" : "Зарегистрироваться"}
        </button>
        <p className="page-lead" style={{ marginTop: "1rem" }}>
          Уже есть аккаунт? <Link href="/login">Войти</Link>
        </p>
      </form>
    </div>
  );
}
