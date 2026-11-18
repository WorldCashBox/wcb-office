"use client";

import { FormEvent, Suspense, useEffect, useId, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { api } from "@/lib/api";
import { AuthShell } from "@/components/AuthShell";

type Preview = { organization: string; mode: "login" | "accept" | "register" | "switch_account" };
const INVITE_KEY = "office:pending-invitation";

function InviteForm() {
  const router = useRouter();
  const params = useSearchParams();
  const linkToken = params.get("token");
  const [token, setToken] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [checking, setChecking] = useState(true);
  const errorId = useId();
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    setChecking(true);
    setError("");
    setPreview(null);
    const value = linkToken || sessionStorage.getItem(INVITE_KEY) || "";
    setToken(value);
    if (value.length < 8 || value.length > 256) {
      setError("Ссылка неполная. Откройте приглашение из письма.");
      setChecking(false);
      return;
    }
    api<Preview>("/api/v1/invitations/preview", {
      method: "POST",
      body: JSON.stringify({ token: value }),
      skipAuthRedirect: true,
    }).then((result) => {
      if (active) setPreview(result);
    }).catch((err) => {
      if (active) setError(err instanceof Error ? err.message : "Не удалось проверить приглашение.");
    }).finally(() => {
      if (active) setChecking(false);
    });
    return () => { active = false; };
  }, [linkToken]);

  function signIn() {
    sessionStorage.setItem(INVITE_KEY, token);
    router.replace("/login?next=%2Finvite");
  }

  async function switchAccount() {
    setLoading(true);
    try {
      await api("/api/v1/auth/logout", { method: "POST" });
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось выйти из аккаунта.");
      setLoading(false);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!preview || (preview.mode !== "accept" && preview.mode !== "register")) return;
    setError("");
    setLoading(true);
    try {
      await api("/api/v1/invitations/accept", {
        method: "POST",
        body: JSON.stringify({
          token,
          password: preview.mode === "register" ? password : undefined,
          first_name: firstName,
          last_name: lastName,
        }),
      });
      sessionStorage.removeItem(INVITE_KEY);
      window.location.replace("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось принять приглашение");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell product="Office">
      <form onSubmit={onSubmit} aria-describedby={error ? errorId : undefined}>
        <div className="auth-shell__panel-head">
          <h1 className="auth-shell__title">Приглашение</h1>
          {preview && <p className="auth-shell__intro">Вас пригласили в «{preview.organization}».</p>}
          {preview?.mode === "login" && <p className="auth-shell__intro">Войдите с адресом, на который пришло письмо.</p>}
          {preview?.mode === "switch_account" && <p className="auth-shell__intro">Вы вошли с другим адресом. Выйдите из аккаунта, чтобы продолжить.</p>}
          {preview?.mode === "register" && <p className="auth-shell__intro">Укажите имя и придумайте пароль длиной не меньше 8 символов.</p>}
        </div>
        {checking && <p role="status">Проверяем приглашение…</p>}
        {preview?.mode === "register" && <>
          <div className="auth-shell__field-row">
            <label className="auth-shell__field" htmlFor="invite-first">
              Имя
              <input id="invite-first" value={firstName} onChange={(e) => setFirstName(e.target.value)} autoComplete="given-name" required maxLength={100} />
            </label>
            <label className="auth-shell__field" htmlFor="invite-last">
              Фамилия
              <input id="invite-last" value={lastName} onChange={(e) => setLastName(e.target.value)} autoComplete="family-name" maxLength={100} />
            </label>
          </div>
          <label className="auth-shell__field" htmlFor="invite-password">
            Пароль
            <span className="auth-shell__password">
              <input
                id="invite-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                type={showPassword ? "text" : "password"}
                minLength={8}
                maxLength={128}
                required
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
        </>}
        {error ? (
          <p id={errorId} className="auth-shell__error" role="alert">
            {error}
          </p>
        ) : null}
        {(preview?.mode === "accept" || preview?.mode === "register") &&
          <button className="auth-shell__submit" type="submit" disabled={loading}>
            {loading ? "Принимаем…" : "Принять приглашение"}
          </button>}
        {preview?.mode === "login" &&
          <button className="auth-shell__submit" type="button" onClick={signIn}>Войти в Office</button>}
        {preview?.mode === "switch_account" &&
          <button className="auth-shell__submit" type="button" onClick={switchAccount} disabled={loading}>Выйти из аккаунта</button>}
        {!checking && !preview && <p className="auth-shell__links"><Link href="/login">Войти в Office</Link></p>}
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
