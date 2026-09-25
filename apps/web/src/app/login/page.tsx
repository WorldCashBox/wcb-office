"use client";

import { FormEvent, Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { BrandLockup } from "@/components/BrandLockup";
import { ThemeToggle } from "@/components/ThemeToggle";
import { isDemoHost } from "@/lib/demo";

type DemoAccount = { label: string; email: string; hint: string };

const DEMO_ACCOUNTS: DemoAccount[] = [
  {
    label: "Руководитель: Мария",
    email: "maria@demo.worldcashbox.ru",
    hint: "Все сделки и суммы",
  },
  {
    label: "Менеджер: Анна",
    email: "anna@demo.worldcashbox.ru",
    hint: "Только свои сделки и суммы",
  },
  {
    label: "Менеджер: Иван",
    email: "ivan@demo.worldcashbox.ru",
    hint: "Только свои сделки и суммы",
  },
];

const DEMO_PASSWORD = "demo2026";

function safeNext(raw: string | null): string {
  const fallback = "/";
  if (!raw) return fallback;
  if (raw.startsWith("/") && !raw.startsWith("//")) return raw;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return fallback;
    const host = u.hostname.toLowerCase();
    if (host === "worldcashbox.ru" || host.endsWith(".worldcashbox.ru")) {
      return u.toString();
    }
  } catch {
    /* ignore */
  }
  return fallback;
}

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [demoMode, setDemoMode] = useState(() => isDemoHost());

  useEffect(() => {
    api<{ demo_mode?: boolean }>("/api/v1/auth/public-config")
      .then((cfg) => {
        if (cfg.demo_mode) {
          setDemoMode(true);
          document.title = "Демо · Вход в Офис";
        }
      })
      .catch(() => {
        /* ignore */
      });
  }, []);

  async function doLogin(loginEmail: string, loginPassword: string) {
    setError("");
    setLoading(true);
    try {
      await api("/api/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });
      if (next.startsWith("http://") || next.startsWith("https://")) {
        window.location.assign(next);
      } else {
        router.replace(next);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось войти. Проверьте email и пароль.");
    } finally {
      setLoading(false);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await doLogin(email, password);
  }

  return (
    <div className="login-wrap">
      {demoMode ? (
        <div className="demo-banner" role="status">
          <strong>Демо</strong>
          <span>· учебные данные · не для реальной работы</span>
        </div>
      ) : null}
      <div className="login-theme">
        {demoMode ? (
          <span className="demo-badge" title="Учебные данные · не для реальной работы">
            Демо
          </span>
        ) : null}
        <ThemeToggle />
      </div>
      <form className="login-card" onSubmit={onSubmit}>
        <BrandLockup href={null} showOfficeBadge />
        <h1>{demoMode ? "Демо Office" : "Вход в Офис"}</h1>
        <p className="page-lead">
          {demoMode
            ? "Выберите роль или войдите вручную. Пароль для всех демо-аккаунтов: demo2026"
            : "Один аккаунт для модулей команды."}
        </p>

        {demoMode ? (
          <div className="demo-role-grid">
            {DEMO_ACCOUNTS.map((a) => (
              <button
                key={a.email}
                type="button"
                className="demo-role-card"
                disabled={loading}
                onClick={() => doLogin(a.email, DEMO_PASSWORD)}
              >
                <span className="demo-role-card__title">{a.label}</span>
                <span className="demo-role-card__hint">{a.hint}</span>
              </button>
            ))}
          </div>
        ) : null}

        <label className="field">
          Email
          <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" required autoComplete="username" />
        </label>
        <label className="field">
          Пароль
          <input
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            type="password"
            required
            autoComplete="current-password"
          />
        </label>
        {error ? <p className="error">{error}</p> : null}
        <button className="btn btn-primary" type="submit" disabled={loading} style={{ width: "100%" }}>
          {loading ? "Вход…" : "Войти"}
        </button>
        {!demoMode ? (
          <p className="page-lead" style={{ marginTop: "1rem" }}>
            <a href="/forgot-password">Забыли пароль?</a>
            {" · "}
            <a href="/signup">Регистрация</a>
          </p>
        ) : null}
      </form>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
