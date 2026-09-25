"use client";

import { FormEvent, Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { api, User } from "@/lib/api";
import { BrandLockup } from "@/components/BrandLockup";
import { ThemeToggle } from "@/components/ThemeToggle";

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
  if (next.startsWith("http://") || next.startsWith("https://")) {
    window.location.assign(next);
  } else {
    window.location.assign(next);
  }
}

function SelectOrgForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [orgs, setOrgs] = useState<OrgRow[]>([]);
  const [me, setMe] = useState<User | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showCreate, setShowCreate] = useState(false);

  useEffect(() => {
    document.title = "Организация · WorldCashbox Офис";
    Promise.all([
      api<User>("/api/v1/auth/me"),
      api<OrgRow[]>("/api/v1/organizations"),
    ])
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
      <div className="login-wrap">
        <div className="login-theme">
          <ThemeToggle />
        </div>
        <div className="login-card">
          <BrandLockup href={null} showOfficeBadge />
          <p className="page-lead">Загрузка…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="login-wrap">
      <div className="login-theme">
        <ThemeToggle />
      </div>
      <div className="login-card">
        <BrandLockup href={null} showOfficeBadge />
        <h1>Выберите организацию</h1>
        <p className="page-lead">
          {me ? (
            <>
              Вы вошли как <strong>{me.email}</strong>. Куда зайти?
            </>
          ) : (
            "Куда зайти?"
          )}
        </p>

        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}

        <ul className="org-pick-list" style={{ listStyle: "none", padding: 0, margin: "0 0 1rem", display: "grid", gap: "0.5rem" }}>
          {orgs.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                className="btn btn-primary"
                style={{ width: "100%", textAlign: "left" }}
                disabled={busy}
                onClick={() => onEnter(o.id)}
              >
                <span style={{ display: "block", fontWeight: 600 }}>{o.name}</span>
                <span style={{ display: "block", opacity: 0.85, fontSize: "0.85em" }}>
                  {ROLE_LABEL[o.role] ?? o.role}
                  {o.slug ? ` · ${o.slug}` : ""}
                  {o.is_current ? " · текущая" : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>

        {showCreate ? (
          <form onSubmit={onCreate} style={{ display: "grid", gap: "0.75rem" }}>
            <label className="field">
              Новая организация
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                maxLength={255}
                disabled={busy}
                placeholder="Название команды"
                autoFocus
              />
            </label>
            <button className="btn btn-primary" type="submit" disabled={busy || !name.trim()} style={{ width: "100%" }}>
              {busy ? "Создание…" : "Создать и войти"}
            </button>
            {orgs.length ? (
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setShowCreate(false)}>
                Отмена
              </button>
            ) : null}
          </form>
        ) : (
          <button
            type="button"
            className="btn btn-ghost"
            style={{ width: "100%" }}
            disabled={busy}
            onClick={() => setShowCreate(true)}
          >
            Создать организацию
          </button>
        )}

        <p className="page-lead" style={{ marginTop: "1rem" }}>
          <button type="button" className="btn btn-ghost" onClick={onLogout} disabled={busy}>
            Выйти
          </button>
          {" · "}
          <Link href="/profile">Профиль</Link>
        </p>
      </div>
    </div>
  );
}

export default function SelectOrgPage() {
  return (
    <Suspense>
      <SelectOrgForm />
    </Suspense>
  );
}
