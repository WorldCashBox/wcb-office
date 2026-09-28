"use client";

import { FormEvent, Suspense, useEffect, useId, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { AuthShell } from "@/components/AuthShell";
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
  const errorId = useId();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [demoMode, setDemoMode] = useState(() => isDemoHost());

  useEffect(() => {
    api<{ demo_mode?: boolean }>("/api/v1/auth/public-config")
      .then((cfg) => {
        if (cfg.demo_mode) {
          setDemoMode(true);
          document.title = "Демо: Вход в Офис";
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
      const select = `/select-org?next=${encodeURIComponent(next)}`;
      router.replace(select);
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
    <AuthShell
      product={demoMode ? "Demo" : "Office"}
      line={
        demoMode
          ? "Учебные данные: выберите роль или войдите вручную."
          : "Рабочее пространство для вашей организации."
      }
      banner={
        demoMode ? (
          <div className="demo-banner" role="status">
            <strong>Демо</strong>
            <span>учебные данные, не для реальной работы</span>
          </div>
        ) : null
      }
      barExtra={
        demoMode ? (
          <span className="demo-badge" title="Учебные данные, не для реальной работы">
            Демо
          </span>
        ) : null
      }
    >
      <form onSubmit={onSubmit} aria-describedby={error ? errorId : undefined}>
        <div className="auth-shell__panel-head">
          <h1 className="auth-shell__title">{demoMode ? "Демо Office" : "Вход"}</h1>
          <p className="auth-shell__intro">
            {demoMode ? "Пароль для всех демо-аккаунтов: demo2026" : "Email и пароль аккаунта Офиса"}
          </p>
        </div>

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

        <label className="auth-shell__field" htmlFor="login-email">
          Email
          <input
            id="login-email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            type="email"
            required
            autoComplete="username"
          />
        </label>

        <label className="auth-shell__field" htmlFor="login-password">
          Пароль
          <span className="auth-shell__password">
            <input
              id="login-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              type={showPassword ? "text" : "password"}
              required
              autoComplete="current-password"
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
          {loading ? "Вход…" : "Войти"}
        </button>

        {!demoMode ? (
          <p className="auth-shell__links">
            <Link href="/forgot-password">Забыли пароль?</Link>
            <Link href="/signup">Регистрация</Link>
          </p>
        ) : null}
      </form>
    </AuthShell>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
