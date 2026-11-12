"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { Select } from "@/components/Select";
import { api } from "@/lib/api";
import { type DirectoryUser, type Grant, GRANT_LEVEL_LABEL } from "@/lib/clients";

type Props = {
  clientId: string;
  owners: DirectoryUser[];
  /** Only a manager or an administrator can take access away. */
  canRevoke: boolean;
  restricted: boolean;
};

const LEVELS = Object.entries(GRANT_LEVEL_LABEL).map(([value, label]) => ({ value, label }));

export function AccessPanel({ clientId, owners, canRevoke, restricted }: Props) {
  const [grants, setGrants] = useState<Grant[] | null>(null);
  const [userId, setUserId] = useState("");
  const [level, setLevel] = useState("read");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setGrants(await api<Grant[]>(`/api/v1/clients/${clientId}/access`));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить доступы");
    }
  }, [clientId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!userId || busy) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/v1/clients/${clientId}/access`, { method: "POST", body: JSON.stringify({ user_id: userId, level }) });
      setUserId("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось выдать доступ");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(uid: string) {
    setError("");
    try {
      await api(`/api/v1/clients/${clientId}/access/${uid}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось отозвать доступ");
    }
  }

  const nameOf = (uid: string) => {
    const u = owners.find((o) => o.id === uid);
    return u ? u.first_name || u.name : uid;
  };

  return (
    <div className="clients-access">
      <p className="muted">
        {restricted
          ? "Клиента видят ответственный, те, кому выдан доступ, и руководители."
          : "Сейчас все сотрудники видят всех клиентов. Выданный доступ начнёт действовать, если включить режим «Только свои и выданные» в настройках."}
      </p>
      {grants && grants.length === 0 ? <p className="muted">Отдельных доступов нет.</p> : null}
      {grants && grants.length > 0 ? (
        <ul className="clients-access__list">
          {grants.map((g) => (
            <li key={g.user_id}>
              <span>
                <strong>{g.user_name || nameOf(g.user_id)}</strong> <span className="muted">{GRANT_LEVEL_LABEL[g.level] ?? g.level}</span>
              </span>
              {canRevoke ? (
                <button className="btn btn-ghost" type="button" onClick={() => void revoke(g.user_id)}>
                  Отозвать
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {!canRevoke && grants && grants.length > 0 ? (
        <p className="muted">Отозвать доступ может только руководитель или администратор.</p>
      ) : null}
      <form className="clients-compose" onSubmit={add}>
        <Select
          value={userId}
          placeholder="Кому выдать доступ"
          aria-label="Сотрудник"
          options={owners.map((o) => ({ value: o.id, label: o.first_name || o.name }))}
          onChange={setUserId}
        />
        <Select value={level} aria-label="Что разрешить" options={LEVELS} onChange={setLevel} />
        <button className="btn btn-primary" type="submit" disabled={!userId || busy}>
          Выдать доступ
        </button>
      </form>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
