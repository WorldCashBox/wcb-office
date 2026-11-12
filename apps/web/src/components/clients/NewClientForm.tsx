"use client";

import { FormEvent, useState } from "react";
import { Select } from "@/components/Select";
import { CustomFieldInput } from "@/components/clients/CustomFieldInput";
import { api } from "@/lib/api";
import { CLIENT_STATUS_OPTIONS, type DirectoryUser, type FieldDef } from "@/lib/clients";

type Props = {
  fields: FieldDef[];
  owners: DirectoryUser[];
  meId: string;
  onCancel: () => void;
  onCreated: (id: string) => void;
};

export function NewClientForm({ fields, owners, meId, onCancel, onCreated }: Props) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState("legal");
  const [inn, setInn] = useState("");
  const [status, setStatus] = useState("active");
  const [ownerId, setOwnerId] = useState(meId);
  const [custom, setCustom] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const clean = Object.fromEntries(Object.entries(custom).filter(([, v]) => v !== null && v !== undefined));
      const created = await api<{ id: string }>("/api/v1/clients", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          kind,
          inn: inn.trim(),
          status,
          owner_id: ownerId || null,
          custom: clean,
        }),
      });
      onCreated(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось создать клиента");
      setBusy(false);
    }
  }

  return (
    <form className="clients-form" onSubmit={submit} aria-label="Новый клиент">
      <div className="clients-form__grid">
        <div className="field clients-field clients-field--wide">
          <label htmlFor="nc-name">Название</label>
          <input id="nc-name" className="input" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
        </div>
        <div className="field clients-field">
          <label>Тип</label>
          <Select
            value={kind}
            aria-label="Тип"
            options={[
              { value: "legal", label: "Юрлицо" },
              { value: "ip", label: "ИП" },
            ]}
            onChange={setKind}
          />
        </div>
        <div className="field clients-field">
          <label htmlFor="nc-inn">ИНН</label>
          <input
            id="nc-inn"
            className="input"
            inputMode="numeric"
            value={inn}
            onChange={(e) => setInn(e.target.value.replace(/\D/g, "").slice(0, 12))}
            placeholder={kind === "legal" ? "10 цифр" : "12 цифр"}
          />
        </div>
        <div className="field clients-field">
          <label>Статус</label>
          <Select value={status} options={CLIENT_STATUS_OPTIONS} aria-label="Статус" onChange={setStatus} />
        </div>
        <div className="field clients-field">
          <label>Ответственный</label>
          <Select
            value={ownerId}
            aria-label="Ответственный"
            options={owners.map((o) => ({ value: o.id, label: o.first_name || o.name }))}
            onChange={setOwnerId}
          />
        </div>
        {fields.map((d) => (
          <CustomFieldInput
            key={d.key}
            def={d}
            value={custom[d.key]}
            onChange={(v) => setCustom({ ...custom, [d.key]: v })}
          />
        ))}
      </div>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="clients-form__actions">
        <button className="btn btn-primary" type="submit" disabled={busy || !name.trim()}>
          Создать
        </button>
        <button className="btn btn-ghost" type="button" onClick={onCancel}>
          Отмена
        </button>
      </div>
    </form>
  );
}
