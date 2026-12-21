"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FormEvent, Suspense, useEffect, useState } from "react";
import { AuthShell } from "@/components/AuthShell";
import styles from "@/components/McpConnections.module.css";
import { api } from "@/lib/api";
import { MCP_OAUTH, scopeGroups, scopeLabel, type McpConsent, type McpScope } from "@/lib/mcp";

function defaultScopes(scopes: McpScope[] = []) {
  return scopes.filter((scope) => scope === "board:read");
}

function ConsentForm() {
  const requestId = useSearchParams().get("request");
  const endpoint = requestId ? `${MCP_OAUTH}/consent/${encodeURIComponent(requestId)}` : "";
  const [consent, setConsent] = useState<McpConsent | null>(null);
  const [organizationId, setOrganizationId] = useState("");
  const [scopes, setScopes] = useState<McpScope[]>([]);
  const [untilRevoked, setUntilRevoked] = useState(false);
  const [busy, setBusy] = useState<"allow" | "deny" | null>(null);
  const [error, setError] = useState("");
  const organization = consent?.organizations.find((org) => org.id === organizationId);

  useEffect(() => {
    document.title = "Подключение к WorldCashBox Office";
    if (!endpoint) return;
    let active = true;
    setConsent(null);
    setUntilRevoked(false);
    setError("");
    api("/api/v1/auth/me")
      .then(() => api<McpConsent>(endpoint))
      .then((result) => {
        if (!active) return;
        const current = result.organizations.find((org) => org.is_current) ?? result.organizations[0];
        setOrganizationId(current?.id ?? "");
        setScopes(defaultScopes(current?.scopes));
        setConsent(result);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error && err.message.startsWith("Запрос на подключение")
          ? err.message : "Не удалось открыть запрос. Запустите вход в Office из приложения ещё раз.");
      });
    return () => { active = false; };
  }, [endpoint]);

  async function decide(action: "allow" | "deny") {
    if (!consent || busy) return;
    setBusy(action);
    setError("");
    try {
      const { redirect_to } = await api<{ redirect_to: string }>(endpoint, {
        method: "POST",
        body: JSON.stringify(action === "allow" ? {
          action, account_id: consent.account_id, organization_id: organizationId, scopes,
          until_revoked: untilRevoked,
        } : { action, account_id: consent.account_id }),
      });
      window.location.replace(redirect_to);
    } catch (err) {
      setError(err instanceof Error && /[А-Яа-я]/.test(err.message)
        ? err.message : "Не удалось сохранить ответ. Попробуйте ещё раз.");
      setBusy(null);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (scopes.length) void decide("allow");
  }

  return (
    <>
      <header className="auth-shell__panel-head">
        <h1 className="auth-shell__title">Доступ к Office</h1>
        {consent && <p className="auth-shell__intro"><strong>{consent.client_name}</strong> запрашивает доступ к Office.</p>}
      </header>

      {!endpoint && <p className="auth-shell__error" role="alert">Запустите вход в Office из приложения.</p>}
      {endpoint && !consent && !error && <p role="status">Загружаем запрос…</p>}
      {!consent && error && <p className="auth-shell__error" role="alert">{error}</p>}
      {!consent && (!endpoint || error) && <Link href="/profile/mcp">Подключения MCP</Link>}

      {consent && (
        <form onSubmit={submit}>
          <dl className={styles.facts}>
            <div><dt>Аккаунт</dt><dd>{consent.account_email}</dd></div>
            <div><dt>Адрес возврата</dt><dd><bdi>{consent.callback_host}</bdi></dd></div>
          </dl>
          {consent.organizations.length > 0 && (
            <label className="auth-shell__field">
              Организация
              <select
                className={`input ${styles.select}`}
                disabled={!!busy}
                value={organizationId}
                onChange={(event) => {
                  const id = event.target.value;
                  setOrganizationId(id);
                  setUntilRevoked(false);
                  setScopes(defaultScopes(consent.organizations.find((org) => org.id === id)?.scopes));
                  setError("");
                }}
              >
                {consent.organizations.map((org) => <option value={org.id} key={org.id}>{org.name}</option>)}
              </select>
            </label>
          )}
          <label className="auth-shell__field">
            Срок доступа
            <select className={`input ${styles.select}`} disabled={!!busy}
              value={untilRevoked ? "until_revoked" : "limited"}
              onChange={event => setUntilRevoked(event.target.value === "until_revoked")}>
              <option value="limited">{consent.access_days} дней</option>
              <option value="until_revoked">До отзыва</option>
            </select>
          </label>
          {untilRevoked && <p className={styles.help}>
            Доступ не истечёт автоматически. Отключить приложение можно в профиле в разделе «Подключения MCP».
          </p>}
          {organization?.scopes.length ? (
            scopeGroups.map((group) => {
              const choices = group.scopes.filter((scope) => organization.scopes.includes(scope));
              return choices.length > 0 && (
                <fieldset className={styles.permissions} key={group.title} disabled={!!busy}>
                  <legend>{group.title}</legend>
                  {choices.map((scope) => (
                    <label className={styles.choice} key={scope}>
                      <input
                        type="checkbox"
                        checked={scopes.includes(scope)}
                        onChange={(event) => setScopes(event.target.checked
                          ? [...scopes, scope] : scopes.filter((item) => item !== scope))}
                      />
                      {scopeLabel[scope]}
                    </label>
                  ))}
                </fieldset>
              );
            })
          ) : <p className={styles.help}>Для этой организации нет разрешений, которые можно выдать приложению.</p>}
          <div className={styles.consentActions}>
            {error && <p className="auth-shell__error" role="alert">{error}</p>}
            <button type="submit" className="auth-shell__submit" disabled={!!busy || !scopes.length}>
              {busy === "allow" ? "Подключаем…" : "Подключить"}
            </button>
            <button type="button" className="btn btn-ghost" disabled={!!busy} onClick={() => decide("deny")}>
              {busy === "deny" ? "Отклоняем…" : "Отклонить"}
            </button>
          </div>
        </form>
      )}
    </>
  );
}

export default function McpConsentPage() {
  return (
    <AuthShell scrollable>
      <Suspense fallback={<p role="status">Загружаем запрос…</p>}>
        <ConsentForm />
      </Suspense>
    </AuthShell>
  );
}
