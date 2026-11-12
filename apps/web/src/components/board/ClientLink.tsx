"use client";

import { useEffect, useState } from "react";
import { Select } from "@/components/Select";
import { api } from "@/lib/api";
import { CLIENT_STATUS_LABEL, type ClientList, type ClientStatus } from "@/lib/clients";

const NONE = "none"; // Select treats "" as nothing chosen

type Option = { id: string; name: string };

/**
 * Клиенты, которых текущий пользователь видит в Office (отбор делает сервер).
 * null — модуля «Клиенты» нет или он недоступен: выбирать клиента нельзя.
 */
export function useClientOptions(): Option[] | null {
  const [options, setOptions] = useState<Option[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    api<ClientList>("/api/v1/clients?limit=200&sort=name", { skipAuthRedirect: true })
      .then((list) => {
        if (!cancelled) setOptions(list.items.map((c) => ({ id: c.id, name: c.name })));
      })
      .catch(() => {
        if (!cancelled) setOptions(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return options;
}

export function ClientSelect({
  options,
  value,
  onChange,
  label = "Клиент из базы",
}: {
  options: Option[];
  value: string | null;
  onChange: (clientId: string | null) => void;
  label?: string;
}) {
  const known = value ? options.some((o) => o.id === value) : true;
  return (
    <Select
      aria-label={label}
      value={value ?? NONE}
      onChange={(v) => onChange(v === NONE ? null : v)}
      options={[
        { value: NONE, label: "Без клиента" },
        ...(known ? [] : [{ value: value as string, label: "Клиент недоступен", disabled: true }]),
        ...options.map((o) => ({ value: o.id, label: o.name })),
      ]}
    />
  );
}

type EngineerView = {
  id: string;
  name: string;
  inn: string;
  status: ClientStatus;
  contacts: { name: string; position: string; phones: string[] }[];
  equipment: { name: string; model: string; serial_number: string; status: string }[];
  custom: { key: string; label: string; value: unknown }[];
};

/** Урезанный вид клиента для исполнителя заявки. Сервер отдаёт его только назначенному на заявку. */
export function EngineerClientCard({ cardId, clientId }: { cardId: string; clientId: string }) {
  const [view, setView] = useState<EngineerView | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setView(null);
    setUnavailable(false);
    api<EngineerView>(`/api/v1/clients/${clientId}/engineer-view?task_id=${encodeURIComponent(cardId)}`, {
      skipAuthRedirect: true,
    })
      .then((v) => {
        if (!cancelled) setView(v);
      })
      .catch(() => {
        if (!cancelled) setUnavailable(true);
      });
    return () => {
      cancelled = true;
    };
  }, [cardId, clientId]);

  if (unavailable || !view) return null;
  return (
    <section className="cm-card cm-client" aria-label="Клиент">
      <h3 className="cm-title">Клиент</h3>
      <p className="cm-client__name">{view.name}</p>
      <p className="board-muted">
        ИНН {view.inn || "не указан"} · {CLIENT_STATUS_LABEL[view.status] ?? view.status}
      </p>
      {view.contacts.length > 0 ? (
        <ul className="cm-client__list" aria-label="Контакты">
          {view.contacts.map((c, i) => (
            <li key={i}>
              <strong>{c.name}</strong>
              {c.position ? <span className="board-muted">, {c.position}</span> : null}
              {c.phones.map((p) => (
                <div key={p}>
                  <a href={`tel:${p.replace(/[^+\d]/g, "")}`}>{p}</a>
                </div>
              ))}
            </li>
          ))}
        </ul>
      ) : null}
      {view.equipment.length > 0 ? (
        <ul className="cm-client__list" aria-label="Оборудование">
          {view.equipment.map((e, i) => (
            <li key={i}>
              {e.name}
              {e.model ? ` ${e.model}` : ""}
              {e.serial_number ? <span className="board-muted">, № {e.serial_number}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {view.custom.map((f) => (
        <p key={f.key}>
          <span className="board-muted">{f.label}: </span>
          {String(f.value)}
        </p>
      ))}
    </section>
  );
}
