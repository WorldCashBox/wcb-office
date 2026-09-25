"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Shell } from "@/components/Shell";
import { PlatformDenied, PlatformTabs, isPlatformAdmin } from "@/components/platform/PlatformChrome";
import { api, User } from "@/lib/api";

type Offering = {
  id: string;
  name: string;
  status: string;
  is_default_signup: boolean;
};

type Subscription = {
  id: string;
  organization_id: string;
  offering_id: string | null;
  status: string;
  source: string;
};

type EntitlementRow = {
  id: string;
  capability_key: string;
  value_json: Record<string, unknown>;
  source: string;
  valid_until: string | null;
};

type PlatformOrg = {
  id: string;
  slug: string | null;
  name: string;
  status: string;
  entitlements_version: number;
  subscription: Subscription | null;
};

type Detail = {
  organization: PlatformOrg;
  entitlements: EntitlementRow[];
};

type Capability = {
  key: string;
  kind: string;
  title: string;
};

export default function PlatformOrgDetailPage() {
  const params = useParams<{ id: string }>();
  const orgId = params.id;
  const [me, setMe] = useState<User | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [offerings, setOfferings] = useState<Offering[]>([]);
  const [capabilities, setCapabilities] = useState<Capability[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [offeringId, setOfferingId] = useState("");
  const [subStatus, setSubStatus] = useState("active");
  const [overrideKey, setOverrideKey] = useState("");
  const [overrideEnabled, setOverrideEnabled] = useState(true);

  const allowed = isPlatformAdmin(me);

  const load = useCallback(async () => {
    setError("");
    try {
      const user = await api<User>("/api/v1/auth/me");
      setMe(user);
      if (user.role !== "admin" || user.org_id !== "wcb") {
        setLoading(false);
        return;
      }
      const [d, offs, caps] = await Promise.all([
        api<Detail>(`/api/v1/platform/organizations/${orgId}/entitlements`),
        api<Offering[]>("/api/v1/platform/offerings"),
        api<Capability[]>("/api/v1/platform/capabilities"),
      ]);
      setDetail(d);
      setOfferings(offs);
      setCapabilities(caps);
      setOfferingId(d.organization.subscription?.offering_id || offs[0]?.id || "");
      setSubStatus(d.organization.subscription?.status || "active");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка загрузки");
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveSubscription(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(`/api/v1/platform/organizations/${orgId}/subscription`, {
        method: "PUT",
        body: JSON.stringify({
          offering_id: offeringId || null,
          status: subStatus,
        }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось обновить подписку");
    } finally {
      setBusy(false);
    }
  }

  async function saveOverride(e: FormEvent) {
    e.preventDefault();
    if (!overrideKey) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/v1/platform/organizations/${orgId}/overrides/${overrideKey}`, {
        method: "PUT",
        body: JSON.stringify({ value_json: { enabled: overrideEnabled } }),
      });
      setOverrideKey("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить override");
    } finally {
      setBusy(false);
    }
  }

  async function removeOverride(key: string) {
    setBusy(true);
    setError("");
    try {
      await api(`/api/v1/platform/organizations/${orgId}/overrides/${key}`, {
        method: "DELETE",
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось удалить override");
    } finally {
      setBusy(false);
    }
  }

  const org = detail?.organization;

  return (
    <Shell title={org?.name || "Организация"}>
      <div className="platform">
        <PlatformTabs />
        <p className="platform-back">
          <Link href="/platform/organizations">← Все организации</Link>
        </p>
        {loading ? (
          <p className="muted">Загрузка…</p>
        ) : !allowed ? (
          <PlatformDenied />
        ) : !detail || !org ? (
          <p className="error">Организация не найдена</p>
        ) : (
          <>
            {error ? <p className="error" role="alert">{error}</p> : null}
            <header className="platform-org-head">
              <h1 className="platform-org-title">{org.name}</h1>
              <p className="muted">
                {org.slug || org.id}, версия entitlements {org.entitlements_version}
              </p>
            </header>

            <form className="people-form" onSubmit={saveSubscription}>
              <h2 className="people-form__title">Подписка</h2>
              <div className="people-form__grid">
                <label className="field">
                  <span>Тариф</span>
                  <select
                    className="input"
                    value={offeringId}
                    onChange={(e) => setOfferingId(e.target.value)}
                  >
                    <option value="">Без тарифа</option>
                    {offerings.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                        {o.is_default_signup ? " (default signup)" : ""}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Статус</span>
                  <select
                    className="input"
                    value={subStatus}
                    onChange={(e) => setSubStatus(e.target.value)}
                  >
                    <option value="active">active</option>
                    <option value="grace">grace</option>
                    <option value="suspended">suspended</option>
                    <option value="cancelled">cancelled</option>
                  </select>
                </label>
              </div>
              <div className="people-form__actions">
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  Назначить
                </button>
              </div>
            </form>

            <form className="people-form" onSubmit={saveOverride}>
              <h2 className="people-form__title">Override</h2>
              <div className="people-form__grid">
                <label className="field">
                  <span>Capability</span>
                  <select
                    className="input"
                    value={overrideKey}
                    onChange={(e) => setOverrideKey(e.target.value)}
                    required
                  >
                    <option value="">Выберите</option>
                    {capabilities.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.key} ({c.kind})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Enabled</span>
                  <select
                    className="input"
                    value={overrideEnabled ? "1" : "0"}
                    onChange={(e) => setOverrideEnabled(e.target.value === "1")}
                  >
                    <option value="1">true</option>
                    <option value="0">false</option>
                  </select>
                </label>
              </div>
              <div className="people-form__actions">
                <button type="submit" className="btn btn-primary" disabled={busy || !overrideKey}>
                  Сохранить override
                </button>
              </div>
            </form>

            <div className="platform-table-wrap">
              <table className="platform-table">
                <thead>
                  <tr>
                    <th>Capability</th>
                    <th>Source</th>
                    <th>Value</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {detail.entitlements.map((row) => (
                    <tr key={row.id}>
                      <td>{row.capability_key}</td>
                      <td>{row.source}</td>
                      <td>
                        <code className="platform-code">
                          {JSON.stringify(row.value_json)}
                        </code>
                      </td>
                      <td>
                        {row.source === "override" ? (
                          <button
                            type="button"
                            className="btn btn-ghost"
                            disabled={busy}
                            onClick={() => void removeOverride(row.capability_key)}
                          >
                            Удалить
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                  {!detail.entitlements.length ? (
                    <tr>
                      <td colSpan={4} className="muted">
                        Entitlements пусты.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Shell>
  );
}
