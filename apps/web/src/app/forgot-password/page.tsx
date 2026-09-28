"use client";

import { FormEvent, useId, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { AuthShell } from "@/components/AuthShell";

export default function ForgotPasswordPage() {
  const errorId = useId();
  const [email, setEmail] = useState("");
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await api("/api/v1/auth/forgot-password", {
        method: "POST",
        body: JSON.stringify({ email }),
      });
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка запроса");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell product="Office" line="Восстановим доступ по ссылке на почту.">
      {done ? (
        <>
          <div className="auth-shell__panel-head">
            <h1 className="auth-shell__title">Проверьте почту</h1>
            <p className="auth-shell__intro">Если аккаунт существует, мы отправили ссылку на почту.</p>
          </div>
          <p className="auth-shell__links">
            <Link href="/login">Ко входу</Link>
          </p>
        </>
      ) : (
        <form onSubmit={onSubmit} aria-describedby={error ? errorId : undefined}>
          <div className="auth-shell__panel-head">
            <h1 className="auth-shell__title">Сброс пароля</h1>
            <p className="auth-shell__intro">Укажите email — пришлём ссылку для нового пароля.</p>
          </div>
          <label className="auth-shell__field" htmlFor="forgot-email">
            Email
            <input
              id="forgot-email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              type="email"
              required
              autoComplete="email"
            />
          </label>
          {error ? (
            <p id={errorId} className="auth-shell__error" role="alert">
              {error}
            </p>
          ) : null}
          <button className="auth-shell__submit" type="submit" disabled={loading}>
            {loading ? "Отправка…" : "Отправить"}
          </button>
          <p className="auth-shell__links">
            <Link href="/login">Ко входу</Link>
          </p>
        </form>
      )}
    </AuthShell>
  );
}
