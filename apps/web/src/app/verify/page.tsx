"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { api } from "@/lib/api";
import { AuthShell } from "@/components/AuthShell";

function mapVerifyError(raw: string): string {
  if (!raw || raw === "Unauthorized" || /^HTTP \d+/.test(raw)) {
    return "Не удалось подтвердить регистрацию. Попробуйте ещё раз или запросите новое письмо.";
  }
  if (raw === "Missing Origin" || raw === "Invalid Origin") {
    return "Не удалось подтвердить. Откройте ссылку из письма заново в этом же браузере.";
  }
  if (/invalid or expired token/i.test(raw)) {
    return "Ссылка недействительна или устарела. Запросите новое письмо на странице входа.";
  }
  if (/signup disabled/i.test(raw)) {
    return "Регистрация сейчас недоступна.";
  }
  return raw;
}

function VerifyForm() {
  const router = useRouter();
  const params = useSearchParams();
  const token = params.get("token") || "";
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!token) {
      setError("В ссылке нет кода подтверждения. Откройте письмо и перейдите по ссылке ещё раз.");
      setLoading(false);
      return;
    }
    let cancelled = false;
    api("/api/v1/signup/verify", {
      method: "POST",
      body: JSON.stringify({ token }),
      skipRefresh: true,
      skipAuthRedirect: true,
    })
      .then(() => {
        if (cancelled) return;
        setDone(true);
        setLoading(false);
        window.setTimeout(() => {
          router.replace("/select-org");
        }, 900);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(mapVerifyError(err instanceof Error ? err.message : ""));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, router]);

  return (
    <AuthShell product="Office">
      <div className="auth-shell__panel-head">
        <h1 className="auth-shell__title">
          {done ? "Email подтверждён" : "Подтверждение"}
        </h1>
        {loading ? (
          <p className="auth-shell__intro">Подтверждаем регистрацию…</p>
        ) : null}
        {done ? (
          <p className="auth-shell__intro">Готово. Переходим в Офис…</p>
        ) : null}
      </div>
      {error ? (
        <>
          <p className="auth-shell__error" role="alert">
            {error}
          </p>
          <p className="auth-shell__links">
            <Link href="/login">Ко входу</Link>
            <Link href="/signup">Регистрация</Link>
          </p>
        </>
      ) : null}
      {done ? (
        <Link className="auth-shell__submit" href="/select-org">
          Продолжить
        </Link>
      ) : null}
    </AuthShell>
  );
}

export default function VerifyPage() {
  return (
    <Suspense>
      <VerifyForm />
    </Suspense>
  );
}
