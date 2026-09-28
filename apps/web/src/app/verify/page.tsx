"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { api } from "@/lib/api";
import { AuthShell } from "@/components/AuthShell";

function VerifyForm() {
  const router = useRouter();
  const params = useSearchParams();
  const token = params.get("token") || "";
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!token) {
      setError("Нет токена подтверждения");
      setLoading(false);
      return;
    }
    api("/api/v1/signup/verify", {
      method: "POST",
      body: JSON.stringify({ token }),
    })
      .then(() => router.replace("/"))
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Не удалось подтвердить");
        setLoading(false);
      });
  }, [token, router]);

  return (
    <AuthShell product="Office" line="Подтверждаем регистрацию аккаунта.">
      <div className="auth-shell__panel-head">
        <h1 className="auth-shell__title">Подтверждение</h1>
        {loading ? <p className="auth-shell__intro">Подтверждаем регистрацию…</p> : null}
      </div>
      {error ? (
        <>
          <p className="auth-shell__error" role="alert">
            {error}
          </p>
          <Link className="auth-shell__submit" href="/login">
            Ко входу
          </Link>
        </>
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
