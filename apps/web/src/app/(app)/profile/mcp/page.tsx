"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import styles from "@/components/McpConnections.module.css";
import { api } from "@/lib/api";
import {
  MCP_CONFIG, MCP_CREDENTIALS, scopeGroups, scopeLabel,
  type McpCredential, type McpOrganization,
} from "@/lib/mcp";

const dateFormat = new Intl.DateTimeFormat("ru-RU", { dateStyle: "long", timeStyle: "short" });

function credentialUrl(organizationId: string, credentialId?: string) {
  const path = credentialId ? `${MCP_CREDENTIALS}/${credentialId}` : MCP_CREDENTIALS;
  return `${path}?organization_id=${encodeURIComponent(organizationId)}`;
}

function deadline(row: McpCredential) {
  if (row.revoked_at) return { label: "Доступ отозван", date: row.revoked_at, active: false };
  if (Date.parse(row.expires_at) <= Date.now()) {
    return { label: "Срок истёк", date: row.expires_at, active: false };
  }
  return { label: "Действует до", date: row.expires_at, active: true };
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
                          {status.label} <time dateTime={status.date}>{dateFormat.format(new Date(status.date))}</time>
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
