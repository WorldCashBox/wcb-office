"use client";

import { FormEvent, Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { api } from "@/lib/api";
import { BrandLockup } from "@/components/BrandLockup";
import { ThemeToggle } from "@/components/ThemeToggle";

function InviteForm() {
  const router = useRouter();
  const params = useSearchParams();
  const token = params.get("token") || "";
  const [password, setPassword] = useState("");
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
    <div className="login-page">
      <div className="login-theme">
        <ThemeToggle />
      </div>
      <form className="login-card" onSubmit={onSubmit}>
        <BrandLockup href={null} showOfficeBadge />
        <h1>Приглашение</h1>
        <p className="page-lead">
          Если у вас ещё нет аккаунта — задайте пароль. Если уже вошли с этим email — пароль не нужен.
        </p>
        <label className="field">
          Имя
          <input value={firstName} onChange={(e) => setFirstName(e.target.value)} />
        </label>
        <label className="field">
          Фамилия
          <input value={lastName} onChange={(e) => setLastName(e.target.value)} />
        </label>
        <label className="field">
          Пароль (для нового аккаунта)
          <input
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            type="password"
            minLength={8}
            autoComplete="new-password"
          />
        </label>
        {error ? <p className="error">{error}</p> : null}
        <button className="btn btn-primary" type="submit" disabled={loading} style={{ width: "100%" }}>
          {loading ? "Принятие…" : "Принять"}
        </button>
        <p className="page-lead" style={{ marginTop: "1rem" }}>
          <Link href="/login">Ко входу</Link>
        </p>
      </form>
    </div>
  );
}

export default function InvitePage() {
  return (
    <Suspense>
      <InviteForm />
    </Suspense>
  );
}
