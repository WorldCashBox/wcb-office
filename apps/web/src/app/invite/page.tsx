"use client";

import { FormEvent, Suspense, useId, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { api } from "@/lib/api";
import { AuthShell } from "@/components/AuthShell";

function InviteForm() {
  const router = useRouter();
  const params = useSearchParams();
  const token = params.get("token") || "";
  const errorId = useId();
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!token) {
      setError("Нет токена приглашения");
      return;
    }
    setError("");
    setLoading(true);
    try {
      await api("/api/v1/invitations/accept", {
        method: "POST",
        body: JSON.stringify({
          token,
          password: password || undefined,
          first_name: firstName,
          last_name: lastName,
        }),
      });
      router.replace("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось принять приглашение");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell product="Office" line="Вас пригласили в организацию команды.">
      <form onSubmit={onSubmit} aria-describedby={error ? errorId : undefined}>
        <div className="auth-shell__panel-head">
          <h1 className="auth-shell__title">Приглашение</h1>
          <p className="auth-shell__intro">
            Новый аккаунт — задайте пароль. Если уже вошли с этим email — пароль не нужен.
          </p>
        </div>
        <div className="auth-shell__field-row">
          <label className="auth-shell__field" htmlFor="invite-first">
            Имя
            <input id="invite-first" value={firstName} onChange={(e) => setFirstName(e.target.value)} autoComplete="given-name" />
          </label>
          <label className="auth-shell__field" htmlFor="invite-last">
            Фамилия
            <input id="invite-last" value={lastName} onChange={(e) => setLastName(e.target.value)} autoComplete="family-name" />
          </label>
        </div>
        <label className="auth-shell__field" htmlFor="invite-password">
          Пароль (для нового аккаунта)
          <span className="auth-shell__password">
            <input
              id="invite-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              type={showPassword ? "text" : "password"}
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
        <button className="auth-shell__submit" type="submit" disabled={loading}>
          {loading ? "Принятие…" : "Принять"}
        </button>
        <p className="auth-shell__links">
          <Link href="/login">Ко входу</Link>
        </p>
      </form>
    </AuthShell>
  );
}

export default function InvitePage() {
  return (
    <Suspense>
      <InviteForm />
    </Suspense>
  );
}
