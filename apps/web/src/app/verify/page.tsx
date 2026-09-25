"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { api } from "@/lib/api";
import { BrandLockup } from "@/components/BrandLockup";
import { ThemeToggle } from "@/components/ThemeToggle";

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
    <div className="login-page">
      <div className="login-theme">
        <ThemeToggle />
      </div>
      <div className="login-card">
        <BrandLockup href={null} showOfficeBadge />
        <h1>Подтверждение</h1>
        {loading ? <p className="page-lead">Подтверждаем регистрацию…</p> : null}
        {error ? (
          <>
            <p className="error">{error}</p>
            <Link className="btn btn-primary" href="/login" style={{ width: "100%", textAlign: "center" }}>
              Ко входу
            </Link>
          </>
        ) : null}
      </div>
    </div>
  );
}

export default function VerifyPage() {
  return (
    <Suspense>
      <VerifyForm />
    </Suspense>
  );
}
