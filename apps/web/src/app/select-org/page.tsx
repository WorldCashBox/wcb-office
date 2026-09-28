"use client";

import { FormEvent, Suspense, useEffect, useId, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { api, User } from "@/lib/api";
import { AuthShell } from "@/components/AuthShell";

type OrgRow = {
  id: string;
  name: string;
  slug: string | null;
  role: string;
  is_current: boolean;
};

const ROLE_LABEL: Record<string, string> = {
  admin: "Админ",
  manager: "Менеджер",
  viewer: "Просмотр",
  owner: "Владелец",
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
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showCreate, setShowCreate] = useState(false);

  useEffect(() => {
    document.title = "Организация: WorldCashbox Офис";
    Promise.all([api<User>("/api/v1/auth/me"), api<OrgRow[]>("/api/v1/organizations")])
      .then(([user, rows]) => {
        setMe(user);
        setOrgs(rows);
        if (!rows.length) setShowCreate(true);
      })
      .catch(() => {
        router.replace(`/login?next=${encodeURIComponent(`/select-org?next=${encodeURIComponent(next)}`)}`);
      })
      .finally(() => setLoading(false));
  }, [router, next]);

  async function onEnter(orgId: string) {
    setError("");
    setBusy(true);
    try {
      await api(`/api/v1/organizations/${orgId}/switch`, { method: "POST" });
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
      <AuthShell product="Office" line="Загружаем ваши организации…">
        <div className="auth-shell__panel-head">
          <h1 className="auth-shell__title">Организация</h1>
          <p className="auth-shell__intro">Загрузка…</p>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell product="Office" line="Выберите рабочее пространство или создайте новое.">
      <div className="auth-shell__panel-head">
        <h1 className="auth-shell__title">Организация</h1>
        <p className="auth-shell__intro">
          {me ? (
            <>
              Вы вошли как <strong>{me.email}</strong>
            </>
          ) : (
            "Куда зайти?"
          )}
        </p>
      </div>

      {error ? (
        <p id={errorId} className="auth-shell__error" role="alert">
          {error}
        </p>
      ) : null}

      {orgs.length ? (
        <ul className="auth-shell__org-list">
          {orgs.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                className={`auth-shell__org${o.is_current ? " is-current" : ""}`}
                disabled={busy}
                onClick={() => onEnter(o.id)}
              >
                <span className="auth-shell__org-name">{o.name}</span>
                <span className="auth-shell__org-meta">
                  {ROLE_LABEL[o.role] ?? o.role}
                  {o.slug ? `, ${o.slug}` : ""}
                  {o.is_current ? ", текущая" : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {showCreate ? (
        <form onSubmit={onCreate}>
          <label className="auth-shell__field" htmlFor="org-create-name">
            Новая организация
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
          <button className="auth-shell__submit" type="submit" disabled={busy || !name.trim()}>
            {busy ? "Создание…" : "Создать и войти"}
          </button>
          {orgs.length ? (
            <button type="button" className="auth-shell__ghost" disabled={busy} onClick={() => setShowCreate(false)}>
              Отмена
            </button>
          ) : null}
        </form>
      ) : (
        <button type="button" className="auth-shell__ghost" disabled={busy} onClick={() => setShowCreate(true)}>
          Создать организацию
        </button>
      )}

      <p className="auth-shell__links">
        <button type="button" className="auth-shell__text-btn" onClick={onLogout} disabled={busy}>
          Выйти
        </button>
        <Link href="/profile">Профиль</Link>
      </p>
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
