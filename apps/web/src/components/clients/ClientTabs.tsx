"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { Select } from "@/components/Select";
import { ProductPicker } from "@/components/ProductPicker";
import { api } from "@/lib/api";
import { type Product, productLabel } from "@/lib/products";
import {
  DEAL_KIND_LABEL,
  DEAL_STATUS_LABEL,
  EQUIPMENT_STATUS_LABEL,
  INTERACTION_LABEL,
  type Branch,
  type Deal,
  type Equipment,
  type Interaction,
  formatDateTime,
  formatMoney,
} from "@/lib/clients";

type Common = { clientId: string; canEdit: boolean; onChanged: () => void };

function useList<T>(path: string) {
  const [items, setItems] = useState<T[] | null>(null);
  const [error, setError] = useState("");
  const reload = useCallback(async () => {
    try {
      setItems(await api<T[]>(path));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить");
    }
  }, [path]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { items, error, reload };
}

export function TimelineTab({ clientId, canEdit, onChanged }: Common) {
  const { items, error, reload } = useList<Interaction>(`/api/v1/clients/${clientId}/interactions?limit=100`);
  const [kind, setKind] = useState("note");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!body.trim() || busy) return;
    setBusy(true);
    setFormError("");
    try {
      await api(`/api/v1/clients/${clientId}/interactions`, {
        method: "POST",
        body: JSON.stringify({ kind, body: body.trim() }),
      });
      setBody("");
      await reload();
      onChanged();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Не удалось сохранить");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="clients-tab">
      {canEdit ? (
        <form className="clients-compose" onSubmit={submit}>
          <Select
            value={kind}
            aria-label="Тип записи"
            options={["note", "call", "meeting", "message", "email"].map((k) => ({ value: k, label: INTERACTION_LABEL[k] }))}
            onChange={setKind}
          />
          <input
            className="input"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Что произошло или о чём договорились"
            aria-label="Запись в ленту"
          />
          <button className="btn btn-primary" type="submit" disabled={busy || !body.trim()}>
            Записать
          </button>
        </form>
      ) : null}
      {formError ? (
        <p className="error" role="alert">
          {formError}
        </p>
      ) : null}
      {error ? <p className="error">{error}</p> : null}
      {items && items.length === 0 ? <p className="muted">В ленте пока пусто.</p> : null}
      <ol className="clients-timeline">
        {(items ?? []).map((i) => (
          <li key={i.id} className={`clients-timeline__item${i.kind === "system" ? " is-system" : ""}`}>
            <div className="clients-timeline__meta">
              <strong>{INTERACTION_LABEL[i.kind] ?? i.kind}</strong>
              <span className="muted">
                {formatDateTime(i.occurred_at)}
                {i.author_name ? `, ${i.author_name}` : ""}
              </span>
            </div>
            {i.body ? <p className="clients-timeline__body">{i.body}</p> : null}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function DealsTab({ clientId, canEdit, onChanged }: Common) {
  const { items, error, reload } = useList<Deal>(`/api/v1/clients/${clientId}/deals`);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState("new_product");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    setFormError("");
    try {
      await api(`/api/v1/clients/${clientId}/deals`, {
        method: "POST",
        body: JSON.stringify({ title: title.trim(), kind, amount: Number(amount || 0) }),
      });
      setTitle("");
      setAmount("");
      await reload();
      onChanged();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Не удалось сохранить");
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(id: string, status: string) {
    await api(`/api/v1/clients/${clientId}/deals/${id}`, { method: "PATCH", body: JSON.stringify({ status }) });
    await reload();
    onChanged();
  }

  return (
    <div className="clients-tab">
      {canEdit ? (
        <form className="clients-compose" onSubmit={submit}>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Продукт или услуга" aria-label="Название сделки" />
          <Select
            value={kind}
            aria-label="Тип сделки"
            options={Object.entries(DEAL_KIND_LABEL).map(([value, label]) => ({ value, label }))}
            onChange={setKind}
          />
          <input
            className="input input--num"
            value={amount}
            inputMode="numeric"
            onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))}
            placeholder="Сумма, ₽"
            aria-label="Сумма"
          />
          <button className="btn btn-primary" type="submit" disabled={busy || !title.trim()}>
            Добавить
          </button>
        </form>
      ) : null}
      {formError ? (
        <p className="error" role="alert">
          {formError}
        </p>
      ) : null}
      {error ? <p className="error">{error}</p> : null}
      {items && items.length === 0 ? <p className="muted">Сделок пока нет.</p> : null}
      {items && items.length > 0 ? (
        <div className="fin-table-wrap">
          <table className="fin-table clients-table">
            <thead>
              <tr>
                <th>Сделка</th>
                <th>Тип</th>
                <th>Сумма</th>
                <th>Статус</th>
                <th>Ответственный</th>
              </tr>
            </thead>
            <tbody>
              {items.map((d) => (
                <tr key={d.id}>
                  <td data-label="Сделка">{d.title}</td>
                  <td data-label="Тип">{DEAL_KIND_LABEL[d.kind] ?? d.kind}</td>
                  <td data-label="Сумма">{formatMoney(d.amount)}</td>
                  <td data-label="Статус">
                    {canEdit ? (
                      <Select
                        value={d.status}
                        aria-label={`Статус сделки ${d.title}`}
                        options={Object.entries(DEAL_STATUS_LABEL).map(([value, label]) => ({ value, label }))}
                        onChange={(v) => void setStatus(d.id, v)}
                      />
                    ) : (
                      DEAL_STATUS_LABEL[d.status] ?? d.status
                    )}
                  </td>
                  <td data-label="Ответственный">{d.owner_name || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

export function BranchesTab({ clientId, canEdit, onChanged }: Common) {
  const { items, error, reload } = useList<Branch>(`/api/v1/clients/${clientId}/branches`);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setFormError("");
    try {
      await api(`/api/v1/clients/${clientId}/branches`, {
        method: "POST",
        body: JSON.stringify({ name: name.trim(), address: address.trim(), phone: phone.trim() }),
      });
      setName("");
      setAddress("");
      setPhone("");
      await reload();
      onChanged();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Не удалось сохранить");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    await api(`/api/v1/clients/${clientId}/branches/${id}`, { method: "DELETE" });
    await reload();
    onChanged();
  }

  return (
    <div className="clients-tab">
      {canEdit ? (
        <form className="clients-compose" onSubmit={submit}>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Филиал / точка" aria-label="Название филиала" />
          <input className="input" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Адрес" aria-label="Адрес филиала" />
          <input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Телефон" aria-label="Телефон филиала" />
          <button className="btn btn-primary" type="submit" disabled={busy || !name.trim()}>
            Добавить филиал
          </button>
        </form>
      ) : null}
      {formError ? <p className="error" role="alert">{formError}</p> : null}
      {error ? <p className="error">{error}</p> : null}
      {items && items.length === 0 ? <p className="muted">Филиалы не добавлены.</p> : null}
      {items && items.length > 0 ? (
        <div className="fin-table-wrap">
          <table className="fin-table clients-table">
            <thead>
              <tr>
                <th>Название</th>
                <th>Адрес</th>
                <th>Телефон</th>
                {canEdit ? <th /> : null}
              </tr>
            </thead>
            <tbody>
              {items.map((b) => (
                <tr key={b.id}>
                  <td data-label="Название">{b.name}</td>
                  <td data-label="Адрес">{b.address || "—"}</td>
                  <td data-label="Телефон">{b.phone || "—"}</td>
                  {canEdit ? (
                    <td data-label="">
                      <button className="btn btn-ghost" type="button" onClick={() => void remove(b.id)}>
                        Убрать
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

export function EquipmentTab({ clientId, canEdit, onChanged }: Common) {
  const { items, error, reload } = useList<Equipment>(`/api/v1/clients/${clientId}/equipment`);
  const { items: branches } = useList<Branch>(`/api/v1/clients/${clientId}/branches`);
  const [name, setName] = useState("");
  const [serial, setSerial] = useState("");
  const [branchId, setBranchId] = useState("");
  const [picked, setPicked] = useState<Product | null>(null);
  const [picker, setPicker] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setFormError("");
    try {
      await api(`/api/v1/clients/${clientId}/equipment`, {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          serial_number: serial.trim(),
          product_id: picked?.id,
          branch_id: branchId || null,
        }),
      });
      setName("");
      setSerial("");
      setBranchId("");
      setPicked(null);
      setPicker(null);
      await reload();
      onChanged();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Не удалось сохранить");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    await api(`/api/v1/clients/${clientId}/equipment/${id}`, { method: "DELETE" });
    await reload();
    onChanged();
  }

  async function linkBranch(id: string, nextBranchId: string | null) {
    setBusy(true);
    setFormError("");
    try {
      await api(`/api/v1/clients/${clientId}/equipment/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ branch_id: nextBranchId }),
      });
      await reload();
      onChanged();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Не удалось сохранить филиал");
    } finally {
      setBusy(false);
    }
  }

  async function linkProduct(id: string, productId: string | null) {
    setBusy(true);
    setFormError("");
    try {
      await api(`/api/v1/clients/${clientId}/equipment/${id}`, {
        method: "PATCH", body: JSON.stringify({ product_id: productId }),
      });
      setPicker(null);
      await reload();
      onChanged();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Не удалось сохранить связь");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="clients-tab">
      {canEdit ? (
        <form className="clients-compose" onSubmit={submit}>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Оборудование, например касса" aria-label="Название оборудования" />
          <input className="input" value={serial} onChange={(e) => setSerial(e.target.value)} placeholder="Серийный номер" aria-label="Серийный номер" />
          {branches && branches.length > 0 ? (
            <Select
              aria-label="Филиал"
              value={branchId || "none"}
              options={[
                { value: "none", label: "Без филиала" },
                ...branches.map((b) => ({
                  value: b.id,
                  label: [b.name, b.address].filter(Boolean).join(" · "),
                })),
              ]}
              onChange={(v) => setBranchId(v === "none" ? "" : v)}
            />
          ) : null}
          <button type="button" className="btn btn-ghost" aria-expanded={picker === "new"}
            onClick={() => setPicker(picker === "new" ? null : "new")}>
            {picked ? productLabel(picked) : "Выбрать товар"}
          </button>
          {picked ? <button type="button" className="btn btn-ghost" onClick={() => setPicked(null)}>Снять привязку</button> : null}
          <button className="btn btn-primary" type="submit" disabled={busy || !name.trim()}>
            Добавить
          </button>
        </form>
      ) : null}
      {canEdit && picker === "new" ? <ProductPicker onPick={(product) => {
        setPicked(product);
        if (!name.trim() || name === picked?.name.slice(0, 255)) setName(product.name.slice(0, 255));
        setPicker(null);
      }} /> : null}
      {formError ? (
        <p className="error" role="alert">
          {formError}
        </p>
      ) : null}
      {error ? <p className="error">{error}</p> : null}
      {items && items.length === 0 ? <p className="muted">Оборудование не добавлено.</p> : null}
      {items && items.length > 0 ? (
        <div className="fin-table-wrap">
          <table className="fin-table clients-table">
            <thead>
              <tr>
                <th>Оборудование</th>
                <th>Серийный номер</th>
                <th>Филиал</th>
                <th>Статус</th>
                {canEdit ? <th /> : null}
              </tr>
            </thead>
            <tbody>
              {items.map((e) => (
                <tr key={e.id}>
                  <td data-label="Оборудование">
                    {e.name}
                    {e.model ? <span className="muted"> {e.model}</span> : null}
                    {e.product_name && e.product_name !== e.name ? (
                      <div className="muted">{e.product_name}</div>
                    ) : null}
                  </td>
                  <td data-label="Серийный номер">{e.serial_number || "—"}</td>
                  <td data-label="Филиал">
                    {canEdit && branches && branches.length > 0 ? (
                      <Select
                        aria-label={`Филиал для ${e.name}`}
                        value={e.branch_id || "none"}
                        options={[
                          { value: "none", label: "—" },
                          ...branches.map((b) => ({
                            value: b.id,
                            label: [b.name, b.address].filter(Boolean).join(" · "),
                          })),
                        ]}
                        onChange={(v) => void linkBranch(e.id, v === "none" ? null : v)}
                      />
                    ) : (
                      e.branch_name || "—"
                    )}
                  </td>
                  <td data-label="Статус">{EQUIPMENT_STATUS_LABEL[e.status] ?? e.status}</td>
                  {canEdit ? (
                    <td data-label="">
                      <button className="btn btn-ghost" type="button" disabled={busy}
                        aria-expanded={picker === e.id} onClick={() => setPicker(picker === e.id ? null : e.id)}>
                        {e.product_id ? "Сменить товар" : "Привязать товар"}
                      </button>
                      {picker === e.id && !busy ? (
                        <ProductPicker onPick={(product) => void linkProduct(e.id, product.id)} />
                      ) : null}
                      {e.product_id && picker === e.id ? (
                        <button className="btn btn-ghost" type="button" disabled={busy}
                          onClick={() => void linkProduct(e.id, null)}>Снять привязку</button>
                      ) : null}
                      <button className="btn btn-ghost" type="button" onClick={() => void remove(e.id)}>
                        Убрать
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
