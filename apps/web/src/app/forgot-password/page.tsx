"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { BrandLockup } from "@/components/BrandLockup";
import { ThemeToggle } from "@/components/ThemeToggle";

export default function ForgotPasswordPage() {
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
    <div className="login-page">
      <div className="login-theme">
        <ThemeToggle />
      </div>
      <form className="login-card" onSubmit={onSubmit}>
        <BrandLockup href={null} showOfficeBadge />
        <h1>Сброс пароля</h1>
        {done ? (
          <p className="page-lead">Если аккаунт существует, мы отправили ссылку на почту.</p>
        ) : (
          <>
            <p className="page-lead">Укажите email — пришлём ссылку для нового пароля.</p>
            <label className="field">
              Email
              <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" required />
            </label>
            {error ? <p className="error">{error}</p> : null}
            <button className="btn btn-primary" type="submit" disabled={loading} style={{ width: "100%" }}>
              {loading ? "Отправка…" : "Отправить"}
            </button>
          </>
        )}
        <p className="page-lead" style={{ marginTop: "1rem" }}>
          <Link href="/login">Ко входу</Link>
        </p>
      </form>
    </div>
  );
}
