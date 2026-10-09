"use client";

import { FormEvent, Suspense, useEffect, useId, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { AuthShell } from "@/components/AuthShell";
import { isDemoHost } from "@/lib/demo";
import { safeNext } from "@/lib/safe-next";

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

const VERIFY_MESSAGE =
  "Сначала подтвердите email — мы отправили ссылку на почту при регистрации. Без этого войти нельзя.";

const EXPIRED_MESSAGE =
  "Срок подтверждения регистрации истёк. Нажмите «Отправить письмо ещё раз» — придёт новая ссылка.";

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const errorId = useId();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [needsVerify, setNeedsVerify] = useState(false);
  const [resendNote, setResendNote] = useState("");
  const [resending, setResending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [demoMode, setDemoMode] = useState(() => isDemoHost());

  useEffect(() => {
    api<{ demo_mode?: boolean }>("/api/v1/auth/public-config", { skipRefresh: true, skipAuthRedirect: true })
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

  useEffect(() => {
    // Cookie existence is not enough — probe session; invalid cookie stays on login.
    let cancelled = false;
    (async () => {
      try {
        await api("/api/v1/auth/me", { skipAuthRedirect: true });
        if (!cancelled) {
          router.replace(`/select-org?next=${encodeURIComponent(next)}`);
        }
      } catch {
        /* stay on login */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router, next]);

  async function doLogin(loginEmail: string, loginPassword: string) {
    setError("");
    setNeedsVerify(false);
    setResendNote("");
    setLoading(true);
    try {
      await api("/api/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
        skipRefresh: true,
        skipAuthRedirect: true,
      });
      const select = `/select-org?next=${encodeURIComponent(next)}`;
      router.replace(select);
    } catch (err) {
      const raw = err instanceof Error ? err.message : "";
      if (raw === "email_not_verified") {
        setNeedsVerify(true);
        setError(VERIFY_MESSAGE);
      } else if (raw === "signup_expired") {
        setNeedsVerify(true);
        setError(EXPIRED_MESSAGE);
      } else if (
        !raw ||
        raw === "Unauthorized" ||
        raw === "Invalid credentials" ||
        /^HTTP 401\b/.test(raw)
      ) {
        setError("Неверный email или пароль");
      } else if (raw === "Missing Origin" || raw === "Invalid Origin") {
        setError("Не удалось войти. Откройте страницу заново и попробуйте ещё раз.");
      } else if (/too many login attempts/i.test(raw)) {
        setError("Слишком много попыток. Подождите пару минут и попробуйте снова.");
      } else {
        setError(raw);
      }
    } finally {
      setLoading(false);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await doLogin(email, password);
  }

  async function onResend() {
    setResendNote("");
    setResending(true);
    try {
      await api("/api/v1/signup/resend-verification", {
        method: "POST",
        body: JSON.stringify({ email }),
        skipRefresh: true,
        skipAuthRedirect: true,
      });
      setResendNote("Письмо отправлено повторно. Проверьте «Входящие» и «Спам».");
    } catch (err) {
      setResendNote(err instanceof Error ? err.message : "Не удалось отправить письмо");
    } finally {
      setResending(false);
    }
  }

  return (
    <AuthShell
      product={demoMode ? "Demo" : "Office"}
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
          <div id={errorId} className="auth-shell__error" role="alert">
            <p>{error}</p>
            {needsVerify ? (
              <p className="auth-shell__error-actions">
                <button
                  type="button"
                  className="auth-shell__text-btn"
                  disabled={resending || !email.trim()}
                  onClick={onResend}
                >
                  {resending ? "Отправка…" : "Отправить письмо ещё раз"}
                </button>
              </p>
            ) : null}
            {resendNote ? <p className="auth-shell__error-note">{resendNote}</p> : null}
          </div>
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
