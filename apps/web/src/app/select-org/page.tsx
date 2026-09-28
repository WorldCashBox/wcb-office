"use client";

import { FormEvent, Suspense, useEffect, useId, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { api, User } from "@/lib/api";
import { AuthShell } from "@/components/AuthShell";
import { Select } from "@/components/Select";

type OrgRow = {
  id: string;
  name: string;
  slug: string | null;
  role: string;
  is_current: boolean;
};

function safeNext(raw: string | null): string {
  const fallback = "/";
  if (!raw) return fallback;
  if (raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/select-org") && !raw.startsWith("/login")) {
    return raw;
  }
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

function enterDestination(next: string) {
  window.location.assign(next);
}

function SelectOrgForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const errorId = useId();
  const [orgs, setOrgs] = useState<OrgRow[]>([]);
  const [me, setMe] = useState<User | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showCreate, setShowCreate] = useState(false);

  const orgOptions = useMemo(
    () => orgs.map((o) => ({ value: o.id, label: o.name })),
    [orgs],
  );

  useEffect(() => {
    document.title = "Организация: WorldCashbox Офис";
    Promise.all([api<User>("/api/v1/auth/me"), api<OrgRow[]>("/api/v1/organizations")])
      .then(([user, rows]) => {
        setMe(user);
        setOrgs(rows);
        const current = rows.find((o) => o.is_current) ?? rows[0];
        setSelectedId(current?.id ?? "");
        if (!rows.length) setShowCreate(true);
      })
      .catch(() => {
        router.replace(`/login?next=${encodeURIComponent(`/select-org?next=${encodeURIComponent(next)}`)}`);
      })
      .finally(() => setLoading(false));
  }, [router, next]);

  async function onEnter(e: FormEvent) {
    e.preventDefault();
    if (!selectedId) return;
    setError("");
    setBusy(true);
    try {
      await api(`/api/v1/organizations/${selectedId}/switch`, { method: "POST" });
      enterDestination(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось войти в организацию");
      setBusy(false);
    }
  }

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await api("/api/v1/organizations", {
        method: "POST",
        body: JSON.stringify({ name: name.trim() }),
      });
      enterDestination(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось создать организацию");
      setBusy(false);
    }
  }

  async function onLogout() {
    try {
      await api("/api/v1/auth/logout", { method: "POST" });
    } catch {
      /* ignore */
    }
    router.replace("/login");
  }

  if (loading) {
    return (
      <AuthShell product="Office">
        <div className="auth-shell__panel-head">
          <h1 className="auth-shell__title">Организация</h1>
          <p className="auth-shell__intro">Загрузка…</p>
        </div>
      </AuthShell>
    );
  }

  if (showCreate) {
    return (
      <AuthShell product="Office">
        <form onSubmit={onCreate} aria-describedby={error ? errorId : undefined}>
          <div className="auth-shell__panel-head">
            <h1 className="auth-shell__title">Новая организация</h1>
            <p className="auth-shell__intro">
              {me ? (
                <>
                  Аккаунт <strong>{me.email}</strong>
                </>
              ) : (
                "Название команды"
              )}
            </p>
          </div>

          <label className="auth-shell__field" htmlFor="org-create-name">
            Название
            <input
              id="org-create-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              maxLength={255}
              disabled={busy}
              placeholder="Название команды"
              autoFocus
            />
          </label>

          {error ? (
            <p id={errorId} className="auth-shell__error" role="alert">
              {error}
            </p>
          ) : null}

          <button className="auth-shell__submit" type="submit" disabled={busy || !name.trim()}>
            {busy ? "Создание…" : "Создать и войти"}
          </button>

          <p className="auth-shell__links">
            {orgs.length ? (
              <button
                type="button"
                className="auth-shell__text-btn"
                disabled={busy}
                onClick={() => {
                  setShowCreate(false);
                  setError("");
                }}
              >
                К выбору
              </button>
            ) : null}
            <button type="button" className="auth-shell__text-btn" onClick={onLogout} disabled={busy}>
              Выйти
            </button>
          </p>
        </form>
      </AuthShell>
    );
  }

  return (
    <AuthShell product="Office">
      <form onSubmit={onEnter} aria-describedby={error ? errorId : undefined}>
        <div className="auth-shell__panel-head">
          <h1 className="auth-shell__title">Организация</h1>
          <p className="auth-shell__intro">
            {me ? (
              <>
                Вы вошли как <strong>{me.email}</strong>
              </>
            ) : (
              "Выберите рабочее пространство"
            )}
          </p>
        </div>

        <div className="auth-shell__field">
          <span id="org-select-label">Организация</span>
          <Select
            className="auth-shell__ui-select"
            aria-label="Организация"
            value={selectedId}
            options={orgOptions}
            onChange={setSelectedId}
            placeholder="Выберите организацию"
          />
        </div>

        {error ? (
          <p id={errorId} className="auth-shell__error" role="alert">
            {error}
          </p>
        ) : null}

        <button className="auth-shell__submit" type="submit" disabled={busy || !selectedId}>
          {busy ? "Вход…" : "Войти"}
        </button>

        <p className="auth-shell__links">
          <button type="button" className="auth-shell__text-btn" onClick={onLogout} disabled={busy}>
            Выйти
          </button>
          <button
            type="button"
            className="auth-shell__text-btn"
            disabled={busy}
            onClick={() => {
              setShowCreate(true);
              setError("");
            }}
          >
            Создать организацию
          </button>
          <Link href="/profile">Профиль</Link>
        </p>
      </form>
    </AuthShell>
  );
}

export default function SelectOrgPage() {
  return (
    <Suspense>
      <SelectOrgForm />
    </Suspense>
  );
}
