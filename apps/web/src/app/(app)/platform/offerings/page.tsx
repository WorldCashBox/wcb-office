"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { PlatformDenied, PlatformTabs, isPlatformAdmin } from "@/components/platform/PlatformChrome";
import { api, User } from "@/lib/api";

type Capability = {
  key: string;
  kind: string;
  title: string;
};

type OfferingItem = {
  id?: string;
  capability_key: string;
  value_json: Record<string, unknown>;
};

type Offering = {
  id: string;
  name: string;
  status: string;
  is_default_signup: boolean;
  description: string;
  items: OfferingItem[];
};

export default function PlatformOfferingsPage() {
  const [me, setMe] = useState<User | null>(null);
  const [offerings, setOfferings] = useState<Offering[]>([]);
  const [capabilities, setCapabilities] = useState<Capability[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);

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
      const [offs, caps] = await Promise.all([
        api<Offering[]>("/api/v1/platform/offerings?include_archived=true"),
        api<Capability[]>("/api/v1/platform/capabilities?kind=module"),
      ]);
      setOfferings(offs);
      setCapabilities(caps);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка загрузки");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function startCreate() {
    setCreating(true);
    setEditingId(null);
    setName("");
    setDescription("");
    setSelectedKeys(capabilities.map((c) => c.key));
  }

  function startEdit(o: Offering) {
    setCreating(false);
    setEditingId(o.id);
    setName(o.name);
    setDescription(o.description || "");
    setSelectedKeys(o.items.map((i) => i.capability_key));
  }

  function cancelForm() {
    setCreating(false);
    setEditingId(null);
    setName("");
    setDescription("");
    setSelectedKeys([]);
  }

  function toggleKey(key: string) {
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError("");
    const items = selectedKeys.map((capability_key) => ({
      capability_key,
      value_json: { enabled: true },
    }));
    try {
      if (editingId) {
        await api(`/api/v1/platform/offerings/${editingId}`, {
          method: "PATCH",
          body: JSON.stringify({ name: name.trim(), description, items }),
        });
      } else {
        await api("/api/v1/platform/offerings", {
          method: "POST",
          body: JSON.stringify({
            name: name.trim(),
            description,
            status: "active",
            items,
          }),
        });
      }
      cancelForm();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить");
    } finally {
      setBusy(false);
    }
  }

  async function setDefault(id: string) {
    setBusy(true);
    setError("");
    try {
      await api(`/api/v1/platform/offerings/${id}/set-default-signup`, { method: "POST" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось назначить default");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell title="Платформа">
      <div className="platform">
        <PlatformTabs />
        {loading ? (
          <p className="muted">Загрузка…</p>
        ) : !allowed ? (
          <PlatformDenied />
        ) : (
          <>
            {error ? <p className="error" role="alert">{error}</p> : null}
            <div className="platform-toolbar">
              <p className="muted platform-lead">
                Наборы модулей для организаций. Изменение тарифа пересчитает доступы всех
                подключённых к нему организаций. Индивидуальные условия сохранятся.
              </p>
              {!creating && !editingId ? (
                <button type="button" className="btn btn-primary" onClick={startCreate}>
                  Новый тариф
                </button>
              ) : null}
            </div>

            {(creating || editingId) && (
              <form className="people-form" onSubmit={onSubmit}>
                <h2 className="people-form__title">
                  {editingId ? "Редактировать тариф" : "Новый тариф"}
                </h2>
                <div className="people-form__grid">
                  <label className="field">
                    <span>Название</span>
                    <input
                      className="input"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      required
                    />
                  </label>
                  <label className="field">
                    <span>Описание</span>
                    <input
                      className="input"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                    />
                  </label>
                </div>
                <fieldset className="people-modules">
                  <legend>Модули</legend>
                  <div className="people-modules__list">
                    {capabilities.map((c) => (
                      <label
                        key={c.key}
                        className={`people-mod${selectedKeys.includes(c.key) ? " is-on" : ""}`}
                      >
                        <input
                          type="checkbox"
                          checked={selectedKeys.includes(c.key)}
                          onChange={() => toggleKey(c.key)}
                        />
                        {c.title || c.key}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div className="people-form__actions">
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    Сохранить
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={cancelForm} disabled={busy}>
                    Отмена
                  </button>
                </div>
              </form>
            )}

            <div className="platform-table-wrap">
              <table className="platform-table">
                <thead>
                  <tr>
                    <th>Название</th>
                    <th>Статус</th>
                    <th>Модули</th>
                    <th>Signup</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {offerings.map((o) => (
                    <tr key={o.id}>
                      <td>
                        <strong>{o.name}</strong>
                        {o.description ? (
                          <div className="muted platform-sub">{o.description}</div>
                        ) : null}
                      </td>
                      <td>{o.status}</td>
                      <td>
                        <span className="platform-chips">
                          {o.items.map((i) => (
                            <span key={i.capability_key} className="platform-chip">
                              {i.capability_key}
                            </span>
                          ))}
                          {!o.items.length ? <span className="muted">пусто</span> : null}
                        </span>
                      </td>
                      <td>{o.is_default_signup ? "default" : "—"}</td>
                      <td className="platform-row-actions">
                        <button
                          type="button"
                          className="btn btn-ghost"
                          disabled={busy}
                          onClick={() => startEdit(o)}
                        >
                          Изменить
                        </button>
                        {!o.is_default_signup && o.status === "active" ? (
                          <button
                            type="button"
                            className="btn btn-ghost"
                            disabled={busy}
                            onClick={() => void setDefault(o.id)}
                          >
                            Сделать default
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                  {!offerings.length ? (
                    <tr>
                      <td colSpan={5} className="muted">
                        Пока нет тарифов. Создайте Starter или другой шаблон.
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
