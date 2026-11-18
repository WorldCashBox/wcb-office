"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";

type Invitation = {
  id: string;
  email: string;
  status: string;
  expires_at: string | null;
};

const statuses: Record<string, string> = {
  pending: "Ожидает принятия",
  accepted: "Принято",
  revoked: "Отозвано",
  expired: "Срок истёк",
};

export function PeopleInvitations({ revision }: { revision: number }) {
  const [rows, setRows] = useState<Invitation[] | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    setError("");
    api<Invitation[]>("/api/v1/organizations/current/invitations?history=true")
      .then((items) => { if (active) setRows(items); })
      .catch(() => { if (active) setError("Не удалось загрузить приглашения."); });
    return () => { active = false; };
  }, [revision, reload]);

  async function revoke(row: Invitation) {
    if (!window.confirm(`Отозвать приглашение для ${row.email}?`)) return;
    setPending(row.id);
    setError("");
    try {
      await api(`/api/v1/organizations/current/invitations/${row.id}`, { method: "DELETE" });
      setRows((items) => items?.map((item) => item.id === row.id ? { ...item, status: "revoked" } : item) ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось отозвать приглашение.");
    } finally {
      setPending(null);
    }
  }

  return (
    <details className="people-form">
      <summary>Приглашения</summary>
      {error && <p role="alert">{error}</p>}
      {!error && rows === null && <p role="status">Загружаем приглашения…</p>}
      {rows?.length === 0 && <p>Приглашений пока нет.</p>}
      {!!rows?.length && <ul>
        {rows.map((row) => (
          <li key={row.id} style={{ marginBlock: 8, overflowWrap: "anywhere" }}>
            <strong>{row.email}</strong>{" "}
            <span>{statuses[row.status] ?? "Статус неизвестен"}</span>{" "}
            {row.status === "pending" && row.expires_at && <span>
              до <time dateTime={row.expires_at}>{new Date(row.expires_at).toLocaleDateString("ru-RU")}</time>
            </span>}{" "}
            {row.status === "pending" && <button className="btn btn-ghost" type="button"
              aria-label={`Отозвать приглашение для ${row.email}`} onClick={() => revoke(row)} disabled={pending !== null}>
              {pending === row.id ? "Отзываем…" : "Отозвать"}
            </button>}
          </li>
        ))}
      </ul>}
      {(rows !== null || error) && <button className="btn" type="button"
        onClick={() => setReload((n) => n + 1)}>Обновить статусы</button>}
    </details>
  );
}
