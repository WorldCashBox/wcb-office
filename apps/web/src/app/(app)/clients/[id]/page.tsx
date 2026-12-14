"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { Select } from "@/components/Select";
import { AccessPanel } from "@/components/clients/AccessPanel";
import { MaintenancePlans } from "@/components/clients/MaintenancePlans";
import { CustomFieldInput } from "@/components/clients/CustomFieldInput";
import { BranchesTab, DealsTab, EquipmentTab, TimelineTab } from "@/components/clients/ClientTabs";
import { api, User } from "@/lib/api";
import {
  CHANNEL_LABEL,
  CLIENT_STATUS_LABEL,
  CLIENT_STATUS_OPTIONS,
  SOURCE_LABEL,
  type ClientDetail,
  type ClientsSettings,
  type DirectoryUser,
  type FieldDef,
  formatDate,
  formatMoney,
} from "@/lib/clients";

type Tab = "timeline" | "deals" | "branches" | "equipment" | "maintenance";
const TABS: { id: Tab; label: string }[] = [
  { id: "timeline", label: "Лента" },
  { id: "deals", label: "Сделки" },
  { id: "branches", label: "Филиалы" },
  { id: "equipment", label: "Оборудование" },
  { id: "maintenance", label: "Повторяющиеся задачи" },
];

export default function ClientCardPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [client, setClient] = useState<ClientDetail | null>(null);
  const [fields, setFields] = useState<FieldDef[]>([]);
  const [owners, setOwners] = useState<DirectoryUser[]>([]);
  const [tab, setTab] = useState<Tab>("timeline");
  const [restricted, setRestricted] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [addingContact, setAddingContact] = useState(false);

  const load = useCallback(async () => {
    try {
      setClient(await api<ClientDetail>(`/api/v1/clients/${id}`));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить клиента");
    }
  }, [id]);

  useEffect(() => {
    api<User>("/api/v1/auth/me")
      .then(async (me) => {
        if (!me.modules?.includes("clients")) {
          router.replace("/");
          return;
        }
        setUser(me);
        const [defs, dir, st] = await Promise.all([
          api<FieldDef[]>("/api/v1/clients/fields"),
          api<DirectoryUser[]>("/api/v1/users/directory"),
          api<ClientsSettings>("/api/v1/clients/settings"),
        ]);
        setFields(defs);
        setOwners(dir);
        setRestricted(st.visibility_mode === "own_and_granted");
        await load();
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Не удалось загрузить"));
  }, [router, load]);

  const sections = fields.reduce<Record<string, FieldDef[]>>((acc, f) => {
    (acc[f.section || "Дополнительно"] ||= []).push(f);
    return acc;
  }, {});

  return (
    <Shell userName={user?.name} userModules={user?.modules} userRole={user?.role} title={client?.name ?? "Клиент"}>
      <div className="clients client-card">
        <Link className="client-card__back" href="/clients">
          Все клиенты
        </Link>
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        {!client && !error ? <p className="muted">Загрузка…</p> : null}

        {client ? (
          <>
            <header className="client-card__head">
              <div>
                <h1 className="client-card__title">{client.name}</h1>
                <p className="muted">
                  {client.kind === "ip" ? "ИП" : "Юрлицо"}
                  {client.inn ? `, ИНН ${client.inn}` : ""}
                  {client.source !== "manual" ? `, источник ${SOURCE_LABEL[client.source] ?? client.source}` : ""}
                </p>
              </div>
              {client.can_edit ? (
                <button className="btn btn-ghost" type="button" onClick={() => setEditing((v) => !v)}>
                  {editing ? "Закрыть" : "Изменить"}
                </button>
              ) : null}
            </header>

            <dl className="client-card__summary">
              <div>
                <dt>Статус</dt>
                <dd>{CLIENT_STATUS_LABEL[client.status] ?? client.status}</dd>
              </div>
              <div>
                <dt>Ответственный</dt>
                <dd>{client.owner_name || "Не назначен"}</dd>
              </div>
              <div>
                <dt>Сделки в работе</dt>
                <dd>{client.summary.deals_open}</dd>
              </div>
              <div>
                <dt>Выиграно</dt>
                <dd>{formatMoney(client.summary.deals_won_amount)}</dd>
              </div>
              <div>
                <dt>Оборудование</dt>
                <dd>{client.summary.equipment_count}</dd>
              </div>
              <div>
                <dt>Последний контакт</dt>
                <dd>{formatDate(client.summary.last_interaction_at) || "Не было"}</dd>
              </div>
            </dl>

            {editing ? (
              <EditForm
                client={client}
                fields={fields}
                owners={owners}
                onSaved={async () => {
                  setEditing(false);
                  await load();
                }}
              />
            ) : (
              Object.entries(sections).map(([section, defs]) => {
                const shown = defs.filter((d) => client.custom[d.key] !== undefined && client.custom[d.key] !== null);
                if (!shown.length) return null;
                return (
                  <section key={section} className="client-card__section">
                    <h2>{section}</h2>
                    <dl className="client-card__fields">
                      {shown.map((d) => (
                        <div key={d.key}>
                          <dt>{d.label}</dt>
                          <dd>
                            {typeof client.custom[d.key] === "boolean"
                              ? client.custom[d.key]
                                ? "Да"
                                : "Нет"
                              : String(client.custom[d.key])}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                );
              })
            )}

            <section className="client-card__section">
              <div className="client-card__section-head">
                <h2>Контакты</h2>
                {client.can_edit ? (
                  <button className="btn btn-ghost" type="button" onClick={() => setAddingContact((v) => !v)}>
                    {addingContact ? "Отмена" : "Добавить контакт"}
                  </button>
                ) : null}
              </div>
              {addingContact ? (
                <ContactForm
                  clientId={client.id}
                  onSaved={async () => {
                    setAddingContact(false);
                    await load();
                  }}
                />
              ) : null}
              {client.contacts.length === 0 ? <p className="muted">Контактов пока нет.</p> : null}
              <ul className="client-card__contacts">
                {client.contacts.map((c) => (
                  <li key={c.id}>
                    <strong>{c.name}</strong>
                    {c.position ? <span className="muted"> {c.position}</span> : null}
                    {c.is_primary ? <span className="muted"> основной</span> : null}
                    <div className="client-card__channels">
                      {c.channels.map((ch) => (
                        <span key={ch.id}>
                          <span className="muted">{CHANNEL_LABEL[ch.kind] ?? ch.kind}</span> {ch.value}
                        </span>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            {client.can_share ? (
              <section className="client-card__section">
                <h2>Доступ</h2>
                <AccessPanel clientId={client.id} owners={owners} canRevoke={client.can_revoke} restricted={restricted} />
              </section>
            ) : null}

            <div className="client-card__tabs" role="tablist" aria-label="Разделы клиента">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  id={`client-tab-${t.id}`}
                  role="tab"
                  type="button"
                  aria-selected={tab === t.id}
                  aria-controls="client-tabpanel"
                  className={`client-card__tab${tab === t.id ? " is-active" : ""}`}
                  onClick={() => setTab(t.id)}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div id="client-tabpanel" role="tabpanel" aria-labelledby={`client-tab-${tab}`}>
              {tab === "timeline" ? <TimelineTab clientId={client.id} canEdit={client.can_edit} onChanged={load} /> : null}
              {tab === "deals" ? <DealsTab clientId={client.id} canEdit={client.can_edit} onChanged={load} /> : null}
              {tab === "branches" ? <BranchesTab clientId={client.id} canEdit={client.can_edit} onChanged={load} /> : null}
              {tab === "equipment" ? <EquipmentTab clientId={client.id} canEdit={client.can_edit} onChanged={load} /> : null}
              {tab === "maintenance" ? <MaintenancePlans clientId={client.id} clientName={client.name} canCreate={client.can_edit} onChanged={load} /> : null}
            </div>
          </>
        ) : null}
      </div>
    </Shell>
  );
}

function EditForm({
  client,
  fields,
  owners,
  onSaved,
}: {
  client: ClientDetail;
  fields: FieldDef[];
  owners: DirectoryUser[];
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(client.name);
  const [inn, setInn] = useState(client.inn);
  const [status, setStatus] = useState<string>(client.status);
  const [ownerId, setOwnerId] = useState(client.owner_id ?? "");
  const [custom, setCustom] = useState<Record<string, unknown>>(client.custom);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const patch: Record<string, unknown> = { name: name.trim(), inn: inn.trim(), status, custom };
      if (ownerId) patch.owner_id = ownerId;
      await api(`/api/v1/clients/${client.id}`, { method: "PATCH", body: JSON.stringify(patch) });
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить");
      setBusy(false);
    }
  }

  return (
    <form className="clients-form" onSubmit={submit} aria-label="Изменить клиента">
      <div className="clients-form__grid">
        <div className="field clients-field clients-field--wide">
          <label htmlFor="ec-name">Название</label>
          <input id="ec-name" className="input" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div className="field clients-field">
          <label htmlFor="ec-inn">ИНН</label>
          <input
            id="ec-inn"
            className="input"
            inputMode="numeric"
            value={inn}
            onChange={(e) => setInn(e.target.value.replace(/\D/g, "").slice(0, 12))}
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
          <CustomFieldInput key={d.key} def={d} value={custom[d.key]} onChange={(v) => setCustom({ ...custom, [d.key]: v })} />
        ))}
      </div>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="clients-form__actions">
        <button className="btn btn-primary" type="submit" disabled={busy || !name.trim()}>
          Сохранить
        </button>
      </div>
    </form>
  );
}

function ContactForm({ clientId, onSaved }: { clientId: string; onSaved: () => Promise<void> }) {
  const [name, setName] = useState("");
  const [position, setPosition] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [primary, setPrimary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const channels = [
      ...(phone.trim() ? [{ kind: "phone", value: phone.trim() }] : []),
      ...(email.trim() ? [{ kind: "email", value: email.trim() }] : []),
    ];
    try {
      await api(`/api/v1/clients/${clientId}/contacts`, {
        method: "POST",
        body: JSON.stringify({ name: name.trim(), position: position.trim(), is_primary: primary, channels }),
      });
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить");
      setBusy(false);
    }
  }

  return (
    <form className="clients-form" onSubmit={submit} aria-label="Новый контакт">
      <div className="clients-form__grid">
        <div className="field clients-field">
          <label htmlFor="ct-name">Имя</label>
          <input id="ct-name" className="input" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div className="field clients-field">
          <label htmlFor="ct-pos">Должность</label>
          <input id="ct-pos" className="input" value={position} onChange={(e) => setPosition(e.target.value)} />
        </div>
        <div className="field clients-field">
          <label htmlFor="ct-phone">Телефон</label>
          <input id="ct-phone" className="input" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </div>
        <div className="field clients-field">
          <label htmlFor="ct-email">Почта</label>
          <input id="ct-email" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <label className="clients-check">
          <input type="checkbox" checked={primary} onChange={(e) => setPrimary(e.target.checked)} /> Основной контакт
        </label>
      </div>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="clients-form__actions">
        <button className="btn btn-primary" type="submit" disabled={busy || !name.trim()}>
          Сохранить контакт
        </button>
      </div>
    </form>
  );
}
