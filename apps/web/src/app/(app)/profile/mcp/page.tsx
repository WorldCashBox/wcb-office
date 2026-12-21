"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import styles from "@/components/McpConnections.module.css";
import { api } from "@/lib/api";
import {
  MCP_CONFIG, MCP_CREDENTIALS, scopeGroups, scopeLabel,
  type McpCredential, type McpOrganization, type McpScope,
} from "@/lib/mcp";

const dateFormat = new Intl.DateTimeFormat("ru-RU", { dateStyle: "long", timeStyle: "short" });

function credentialUrl(organizationId: string, credentialId?: string) {
  const path = credentialId ? `${MCP_CREDENTIALS}/${credentialId}` : MCP_CREDENTIALS;
  return `${path}?organization_id=${encodeURIComponent(organizationId)}`;
}

function deadline(row: McpCredential) {
  if (row.revoked_at) return { label: "Доступ отозван", date: row.revoked_at, active: false };
  if (row.expires_at === null) return { label: "До отзыва", date: null, active: true };
  if (Date.parse(row.expires_at) <= Date.now()) {
    return { label: "Срок истёк", date: row.expires_at, active: false };
  }
  return { label: "Действует до", date: row.expires_at, active: true };
}

function TokenForm({ organizationId, busy, setBusy, onCreated }: {
  organizationId: string;
  busy: boolean;
  setBusy: (value: boolean) => void;
  onCreated: () => void;
}) {
  const [permissions, setPermissions] = useState<{ account_id: string; scopes: McpScope[] }>();
  const [selected, setSelected] = useState<McpScope[]>([]);
  const [token, setToken] = useState("");
  const [untilRevoked, setUntilRevoked] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    api<{ account_id: string; scopes: McpScope[] }>(
      `${MCP_CREDENTIALS}/permissions?organization_id=${encodeURIComponent(organizationId)}`
    ).then((data) => {
      if (!active) return;
      setPermissions(data);
      setSelected(data.scopes.filter(s => s === "board:read"));
    }).catch(() => { if (active) setError("Не удалось получить права. Обновите страницу."); });
    return () => { active = false; };
  }, [organizationId]);

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !permissions || !selected.length) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const result = await api<{ token: string }>(MCP_CREDENTIALS, {
        method: "POST",
        body: JSON.stringify({
          account_id: permissions.account_id, organization_id: organizationId,
          name: form.get("name"), scopes: selected,
          ...(untilRevoked ? { until_revoked: true } : { expires_in_days: Number(form.get("days")) }),
        }),
      });
      setToken(result.token);
      setCopied(false);
      onCreated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось создать токен.");
    } finally { setBusy(false); }
  }

  if (token) return (
    <div className={styles.panel}>
      <strong>Токен создан</strong>
      <p>Скопируйте его сейчас. После закрытия посмотреть токен повторно нельзя.</p>
      <div className={styles.address}>
        <input aria-label="Новый токен" ref={field} className="input" type="password"
          autoComplete="off" readOnly value={token} />
        <button type="button" className="btn btn-primary" onClick={async () => {
          try {
            setError("");
            await navigator.clipboard.writeText(token);
            setCopied(true);
          } catch {
            if (field.current) field.current.type = "text";
            field.current?.select();
            setError("Не удалось скопировать. Выделите токен и скопируйте вручную.");
          }
        }}>Скопировать токен</button>
        <button className="btn" type="button" onClick={() => { setToken(""); setError(""); }}>Закрыть</button>
      </div>
      {copied && <p role="status">Токен скопирован</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );

  return (
    <form className={styles.panel} onSubmit={create}>
      <h3 className={styles.entryTitle}>Новый токен для агента</h3>
      <label className="field">Название подключения
        <input name="name" className="input" required maxLength={100} pattern=".*\S.*"
          placeholder="Например, Claude" disabled={busy} />
      </label>
      <label className="field">Срок действия в днях (1–90)
        <input className="input" name="days" type="number" defaultValue={30} required min={1} max={90} disabled={busy || untilRevoked} />
      </label>
      <label className={styles.choice}>
        <input type="checkbox" checked={untilRevoked} disabled={busy}
          onChange={event => setUntilRevoked(event.target.checked)} />
        До отзыва доступа
      </label>
      {scopeGroups.map(group => {
        const choices = group.scopes.filter(s => permissions?.scopes.includes(s));
        return choices.length > 0 && (
          <fieldset className={styles.permissions} key={group.title} disabled={busy}>
            <legend>{group.title}</legend>
            {choices.map(s => (
              <label className={styles.choice} key={s}>
                <input type="checkbox" checked={selected.includes(s)} onChange={event =>
                  setSelected(event.target.checked ? [...selected, s] : selected.filter(item => item !== s))} />
                {scopeLabel[s]}
              </label>
            ))}
          </fieldset>
        );
      })}
      <p className={styles.help}>{permissions?.scopes.length === 0
        ? "В этой организации у вас нет доступных разрешений MCP."
        : "Удаление задач и клиентов через MCP запрещено."}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div><button className="btn btn-primary" disabled={busy || !selected.length}>Создать токен</button></div>
    </form>
  );
}

export default function McpConnectionsPage() {
  const [server, setServer] = useState<string | null>();
  const [organizations, setOrganizations] = useState<McpOrganization[]>([]);
  const [organizationId, setOrganizationId] = useState("");
  const [rows, setRows] = useState<McpCredential[] | null>(null);
  const [confirmId, setConfirmId] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [notice, setNotice] = useState("");
  const [formKey, setFormKey] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const address = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.title = "Подключения MCP | WorldCashBox Office";
    let active = true;
    async function load() {
      try {
        const config = await api<{ mcp_url?: string | null }>(MCP_CONFIG);
        if (!active) return;
        if (config.mcp_url) {
          await api("/api/v1/auth/me");
          const all = await api<(McpOrganization & { slug: string | null })[]>("/api/v1/organizations");
          if (!active) return;
          const eligible = all.filter((org) => org.slug);
          setOrganizations(eligible);
          setOrganizationId(eligible.find((org) => org.is_current)?.id ?? eligible[0]?.id ?? "");
        }
        setServer(config.mcp_url ?? null);
      } catch {
        if (active) setLoadError("Не удалось открыть подключения. Обновите страницу.");
      }
    }
    void load();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!organizationId) return;
    let active = true;
    api<McpCredential[]>(credentialUrl(organizationId))
      .then((items) => { if (active) setRows(items); })
      .catch(() => { if (active) setActionError("Не удалось загрузить список подключений."); });
    return () => { active = false; };
  }, [organizationId, attempt]);

  async function copyAddress() {
    if (!server) return;
    try {
      await navigator.clipboard.writeText(server);
      setCopyStatus("Адрес скопирован");
    } catch {
      address.current?.select();
      setCopyStatus("Адрес выделен. Скопируйте его из поля.");
    }
  }

  async function revoke(id: string) {
    setBusy(true);
    setNotice("");
    setActionError("");
    try {
      await api(credentialUrl(organizationId, id), { method: "DELETE" });
      setConfirmId("");
      setRows(null);
      setAttempt((value) => value + 1);
      setFormKey(n => n + 1);
      setNotice("Доступ отозван.");
    } catch {
      setActionError("Не удалось отозвать доступ. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.management}>
      <header className={styles.heading}>
        <Link href="/profile">Профиль</Link>
        <h1 className="page-title">Подключения MCP</h1>
      </header>

      {loadError && <p className="error" role="alert">{loadError}</p>}
      {server === undefined && !loadError && <p role="status">Загружаем настройки…</p>}
      {server === null && <p>MCP выключен в этом Office.</p>}

      {server && (
        <>
          <section className={`profile__panel ${styles.panel}`} aria-labelledby="mcp-server-title">
            <h2 className="profile__panel-title" id="mcp-server-title">Адрес MCP-сервера</h2>
            <div className={styles.address}>
              <input ref={address} className="input" value={server} readOnly aria-labelledby="mcp-server-title" />
              <button className="btn btn-primary" type="button" onClick={copyAddress}>Скопировать адрес</button>
            </div>
            <p className="profile__panel-lead">
              Добавьте адрес в настройках MCP вашего приложения. Когда оно откроет Office, выберите организацию и права.
            </p>
            {copyStatus && <p className={styles.help} role="status">{copyStatus}</p>}
          </section>

          <section className={`profile__panel ${styles.panel}`} aria-labelledby="mcp-list-title">
            <h2 className="profile__panel-title" id="mcp-list-title">Ваши подключения</h2>
            {organizations.length > 0 ? (
              <label className="field">
                Организация
                <select
                  className={`input ${styles.select}`}
                  value={organizationId}
                  disabled={busy}
                  onChange={(event) => {
                    setRows(null);
                    setConfirmId("");
                    setNotice("");
                    setActionError("");
                    setOrganizationId(event.target.value);
                  }}
                >
                  {organizations.map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}
                </select>
              </label>
            ) : <p className={styles.help}>У вас пока нет доступных организаций.</p>}

            {organizationId && <TokenForm key={organizationId + formKey} organizationId={organizationId}
              busy={busy} setBusy={setBusy} onCreated={() => {
                setNotice(""); setActionError(""); setConfirmId(""); setAttempt(n => n + 1);
              }} />}
            {actionError && <p className="error" role="alert">{actionError}</p>}
            {notice && <p className="profile__ok" role="status">{notice}</p>}
            {organizationId && rows === null && (
              actionError ? (
                <div><button className="btn" type="button" onClick={() => {
                  setActionError("");
                  setAttempt((value) => value + 1);
                }}>Повторить</button></div>
              ) : <p className={styles.help} role="status">Загружаем подключения…</p>
            )}
            {rows?.length === 0 && <p className={styles.help}>В этой организации пока нет подключений.</p>}
            {!!rows?.length && (
              <ul className={styles.entries}>
                {rows.map((row) => {
                  const status = deadline(row);
                  return (
                    <li key={row.id} className={styles.entry}>
                      <div className={styles.entryHeader}>
                        <h3 className={styles.entryTitle}>{row.name}</h3>
                        <span className={`${styles.status} ${status.active ? styles.active : ""}`}>
                          {status.label} {status.date && <time dateTime={status.date}>{dateFormat.format(new Date(status.date))}</time>}
                        </span>
                      </div>
                      <ul className={styles.scopeList}>
                        {scopeGroups.flatMap((group) => group.scopes
                          .filter((scope) => row.scopes.includes(scope))
                          .map((scope) => (
                            <li key={scope}>{group.title}. {scopeLabel[scope]}</li>
                          )))}
                      </ul>
                      {status.active && (
                        confirmId === row.id ? (
                          <div className={styles.actions}>
                            <button className="btn btn-danger-solid" type="button" disabled={busy} onClick={() => revoke(row.id)}>
                              {busy ? "Отзываем…" : "Подтвердить отзыв"}
                            </button>
                            <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => setConfirmId("")}>
                              Отмена
                            </button>
                          </div>
                        ) : (
                          <div>
                            <button
                              className="btn btn-ghost"
                              type="button"
                              disabled={busy}
                              aria-label={`Отозвать доступ у ${row.name}`}
                              onClick={() => { setConfirmId(row.id); setActionError(""); }}
                            >
                              Отозвать доступ
                            </button>
                          </div>
                        )
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
