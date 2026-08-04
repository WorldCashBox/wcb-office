"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Shell } from "@/components/Shell";
import { api, User, getToken } from "@/lib/api";
import {
  Access,
  canEditKb,
  Counterparty,
  Project,
  Resource,
  RESOURCE_TYPE_OPTIONS,
  resourceTypeLabel,
  ROLE_OPTIONS,
  roleLabel,
} from "@/lib/kb";

type LinkRow = {
  id: string;
  role: string;
  counterparty_id: string | null;
  counterparty_name?: string | null;
  target_resource_name?: string | null;
};

export default function ResourceDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = String(params.id || "");
  const [user, setUser] = useState<User | null>(null);
  const [resource, setResource] = useState<Resource | null>(null);
  const [accesses, setAccesses] = useState<Access[]>([]);
  const [links, setLinks] = useState<LinkRow[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [counterparties, setCounterparties] = useState<Counterparty[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [typeVal, setTypeVal] = useState("site");
  const [projectId, setProjectId] = useState("");
  const [url, setUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [isOurs, setIsOurs] = useState(true);
  const [counterpartyId, setCounterpartyId] = useState("");
  const [accessLabel, setAccessLabel] = useState("");
  const [accessLogin, setAccessLogin] = useState("");
  const [accessSecret, setAccessSecret] = useState("");
  const [accessUrl, setAccessUrl] = useState("");
  const [accessHint, setAccessHint] = useState("");
  const [linkRole, setLinkRole] = useState("hosted_at");
  const [linkCpId, setLinkCpId] = useState("");
  const [editingAccessId, setEditingAccessId] = useState<string | null>(null);

  const editable = canEditKb(user?.role);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [u, found, a, l] = await Promise.all([
        api<User>("/api/v1/auth/me"),
        api<Resource>(`/api/v1/knowledge/resources/${id}`),
        api<Access[]>(`/api/v1/knowledge/resources/${id}/accesses`),
        api<LinkRow[]>(`/api/v1/knowledge/resources/${id}/links`),
      ]);
      setUser(u);
      setResource(found);
      setAccesses(a);
      setLinks(l);
    } catch (e) {
      setResource(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    if (!getToken()) {
      window.location.href = `/login?next=/kb/resources/${id}`;
      return;
    }
    load();
  }, [id, load]);

  useEffect(() => {
    if (!editable) return;
    Promise.all([
      api<Project[]>("/api/v1/knowledge/projects"),
      api<Counterparty[]>("/api/v1/knowledge/counterparties"),
    ])
      .then(([projs, cps]) => {
        setProjects(projs);
        setCounterparties(cps);
      })
      .catch(() => undefined);
  }, [editable]);

  useEffect(() => {
    const base = "Техкарты · WorldCashbox Офис";
    document.title = resource?.name ? `${resource.name} · ${base}` : base;
  }, [resource?.name]);

  function beginEdit() {
    if (!resource) return;
    setName(resource.name);
    setTypeVal(resource.type || "other");
    setProjectId(resource.project_id || "");
    setUrl(resource.url || "");
    setNotes(resource.notes || "");
    setIsOurs(resource.is_ours);
    setCounterpartyId(resource.counterparty_id || "");
    setEditingAccessId(null);
    setError("");
    setEditing(true);
  }

  async function onSave(e: FormEvent) {
    e.preventDefault();
    if (!resource) return;
    setSaving(true);
    setError("");
    try {
      const updated = await api<Resource>(`/api/v1/knowledge/resources/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: name.trim(),
          type: typeVal,
          url: url.trim(),
          notes: notes.trim(),
          is_ours: isOurs,
          counterparty_id: counterpartyId || null,
          project_id: projectId || null,
        }),
      });
      setResource(updated);
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function onDelete() {
    if (!window.confirm(`Удалить ресурс «${resource?.name}»?`)) return;
    setError("");
    try {
      await api(`/api/v1/knowledge/resources/${id}`, { method: "DELETE" });
      router.push("/kb?tab=resources");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function reveal(accessId: string) {
    const data = await api<{ secret: string }>(`/api/v1/knowledge/accesses/${accessId}/secret`);
    setAccesses((prev) => prev.map((a) => (a.id === accessId ? { ...a, secret: data.secret } : a)));
  }

  async function addAccess(e: FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api("/api/v1/knowledge/accesses", {
        method: "POST",
        body: JSON.stringify({
          resource_id: id,
          label: accessLabel.trim(),
          login: accessLogin.trim(),
          secret: accessSecret,
          url: accessUrl.trim(),
          instructions: accessHint.trim(),
        }),
      });
      setAccessLabel("");
      setAccessLogin("");
      setAccessSecret("");
      setAccessUrl("");
      setAccessHint("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function saveAccessEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingAccessId) return;
    setError("");
    try {
      await api(`/api/v1/knowledge/accesses/${editingAccessId}`, {
        method: "PATCH",
        body: JSON.stringify({
          label: accessLabel.trim(),
          login: accessLogin.trim(),
          secret: accessSecret === "" ? null : accessSecret,
          url: accessUrl.trim(),
          instructions: accessHint.trim(),
        }),
      });
      setEditingAccessId(null);
      setAccessLabel("");
      setAccessLogin("");
      setAccessSecret("");
      setAccessUrl("");
      setAccessHint("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function startAccessEdit(a: Access) {
    setEditingAccessId(a.id);
    setAccessLabel(a.label);
    setAccessLogin(a.login || "");
    setAccessSecret("");
    setAccessUrl(a.url || "");
    setAccessHint(a.instructions || "");
  }

  async function removeAccess(accessId: string, label: string) {
    if (!window.confirm(`Удалить доступ «${label}»?`)) return;
    setError("");
    try {
      await api(`/api/v1/knowledge/accesses/${accessId}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function addLink(e: FormEvent) {
    e.preventDefault();
    if (!linkCpId) return;
    setError("");
    try {
      await api(`/api/v1/knowledge/resources/${id}/links`, {
        method: "POST",
        body: JSON.stringify({ role: linkRole, counterparty_id: linkCpId }),
      });
      setLinkCpId("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function removeLink(linkId: string) {
    if (!window.confirm("Убрать связь?")) return;
    setError("");
    try {
      await api(`/api/v1/knowledge/links/${linkId}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <Shell userName={user?.name}>
      <nav className="kb-crumb" aria-label="Навигация">
        <Link href="/kb?tab=resources">Техкарты</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{resource?.name || "…"}</span>
      </nav>

      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {loading && !resource ? (
        <p className="empty-hint" aria-live="polite">
          Загрузка…
        </p>
      ) : null}

      {resource ? (
        <>
          {!editing ? (
            <header className="kb-detail-head">
              <div className="kb-detail-head__top">
                <h1 className="page-title">{resource.name}</h1>
                {editable ? (
                  <div className="kb-detail-actions">
                    <button className="btn" type="button" onClick={beginEdit}>
                      Изменить
                    </button>
                    <button className="btn btn-danger" type="button" onClick={() => onDelete()}>
                      Удалить
                    </button>
                  </div>
                ) : null}
              </div>
              <p className="kb-detail-meta">
                {resourceTypeLabel(resource.type)}
                {resource.project_id && resource.project_name ? (
                  <>
                    {" · "}
                    <Link href={`/kb/projects/${resource.project_id}`}>{resource.project_name}</Link>
                  </>
                ) : null}
              </p>
              {resource.url || resource.notes ? (
                <details className="kb-details" style={{ marginTop: "0.85rem" }}>
                  <summary>Ссылка и заметки</summary>
                  <div className="kb-details__body">
                    {resource.url ? (
                      <p className="kb-detail-meta" style={{ margin: 0 }}>
                        <a href={resource.url} target="_blank" rel="noreferrer">
                          {resource.url}
                        </a>
                      </p>
                    ) : null}
                    {resource.notes ? <p className="muted" style={{ margin: 0 }}>{resource.notes}</p> : null}
                  </div>
                </details>
              ) : null}
            </header>
          ) : (
            <form className="kb-edit" onSubmit={onSave}>
              <div className="kb-edit__quick">
                <label className="field">
                  Название
                  <input value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
                </label>
                <label className="field">
                  Тип
                  <select value={typeVal} onChange={(e) => setTypeVal(e.target.value)}>
                    {RESOURCE_TYPE_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Проект
                  <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                    <option value="">—</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <details className="kb-details">
                <summary>Ссылка, заметки, владелец</summary>
                <div className="kb-details__body">
                  <label className="field">
                    URL
                    <input
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="https://…"
                      inputMode="url"
                    />
                  </label>
                  <label className="field">
                    Заметки
                    <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} />
                  </label>
                  <div className="kb-add__row">
                    <label className="field">
                      Контрагент-владелец
                      <select value={counterpartyId} onChange={(e) => setCounterpartyId(e.target.value)}>
                        <option value="">—</option>
                        {counterparties.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field" style={{ justifyContent: "flex-end" }}>
                      <span className="visually-hidden">Наш ресурс</span>
                      <span className="row" style={{ minHeight: "2.6rem" }}>
                        <input
                          type="checkbox"
                          checked={isOurs}
                          onChange={(e) => setIsOurs(e.target.checked)}
                          id="res-ours"
                        />
                        <label htmlFor="res-ours" style={{ fontWeight: 500 }}>
                          наш ресурс
                        </label>
                      </span>
                    </label>
                  </div>
                </div>
              </details>

              <div className="kb-edit__actions">
                <button className="btn btn-primary" type="submit" disabled={saving} aria-busy={saving}>
                  {saving ? "Сохраняю…" : "Сохранить"}
                </button>
                <button
                  className="btn btn-ghost"
                  type="button"
                  disabled={saving}
                  onClick={() => setEditing(false)}
                >
                  Отмена
                </button>
              </div>
            </form>
          )}

          <section className="kb-block">
            <h2 className="section-title">Связи</h2>
            {links.length === 0 ? <p className="empty-hint">Нет связей.</p> : null}
            {links.length > 0 ? (
              <ul className="kb-plain-list">
                {links.map((l) => (
                  <li key={l.id}>
                    <span className="kb-plain-list__role">{roleLabel(l.role)}</span>
                    {l.counterparty_id ? (
                      <Link href={`/kb/counterparties/${l.counterparty_id}`}>
                        {l.counterparty_name || "контрагент"}
                      </Link>
                    ) : (
                      <span>{l.target_resource_name}</span>
                    )}
                    {editable ? (
                      <span className="kb-plain-list__actions">
                        <button
                          className="btn btn-ghost"
                          type="button"
                          onClick={() => removeLink(l.id)}
                        >
                          Убрать
                        </button>
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {editable ? (
              <form className="kb-inline-form" onSubmit={addLink}>
                <div className="kb-add__row">
                  <label className="field">
                    Роль
                    <select value={linkRole} onChange={(e) => setLinkRole(e.target.value)}>
                      {ROLE_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    Контрагент
                    <select
                      value={linkCpId}
                      onChange={(e) => setLinkCpId(e.target.value)}
                      required
                    >
                      <option value="">—</option>
                      {counterparties.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <button className="btn" type="submit">
                  Добавить связь
                </button>
              </form>
            ) : null}
          </section>

          <section className="kb-block">
            <h2 className="section-title">Доступы</h2>
            {accesses.length === 0 ? <p className="empty-hint">Нет записей.</p> : null}
            <ul className="kb-access-list">
              {accesses.map((a) => (
                <li key={a.id} className="kb-access">
                  <div className="kb-access__top">
                    <strong>{a.label}</strong>
                    {a.url ? (
                      <a href={a.url} target="_blank" rel="noreferrer">
                        кабинет
                      </a>
                    ) : null}
                  </div>
                  {a.login ? <p className="kb-access__line">Логин: {a.login}</p> : null}
                  {a.instructions ? <p className="muted">{a.instructions}</p> : null}
                  {a.has_secret ? (
                    <div className="row">
                      {a.secret != null ? (
                        <code className="secret-code">{a.secret}</code>
                      ) : (
                        <span className="muted">Секрет скрыт</span>
                      )}
                      <button
                        className="btn"
                        type="button"
                        onClick={() => reveal(a.id).catch((e) => setError(e.message))}
                      >
                        Показать
                      </button>
                    </div>
                  ) : null}
                  {editable ? (
                    <div className="kb-access__actions">
                      <button className="btn" type="button" onClick={() => startAccessEdit(a)}>
                        Править
                      </button>
                      <button
                        className="btn btn-danger"
                        type="button"
                        onClick={() => removeAccess(a.id, a.label)}
                      >
                        Удалить
                      </button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>

            {editable ? (
              <details className="kb-details" style={{ marginTop: "0.85rem" }} open={!!editingAccessId}>
                <summary>{editingAccessId ? "Правка доступа" : "Добавить доступ"}</summary>
                <form
                  className="kb-details__body"
                  onSubmit={editingAccessId ? saveAccessEdit : addAccess}
                >
                  <div className="kb-add__row">
                    <label className="field">
                      Название
                      <input
                        value={accessLabel}
                        onChange={(e) => setAccessLabel(e.target.value)}
                        required
                        placeholder="Основной вход"
                      />
                    </label>
                    <label className="field">
                      Логин
                      <input value={accessLogin} onChange={(e) => setAccessLogin(e.target.value)} />
                    </label>
                  </div>
                  <details className="kb-details">
                    <summary>Пароль, URL кабинета, подсказка</summary>
                    <div className="kb-details__body">
                      <label className="field">
                        {editingAccessId ? "Новый пароль (пусто — не менять)" : "Пароль / секрет"}
                        <input
                          type="password"
                          value={accessSecret}
                          onChange={(e) => setAccessSecret(e.target.value)}
                          autoComplete="new-password"
                        />
                      </label>
                      <label className="field">
                        URL кабинета
                        <input
                          value={accessUrl}
                          onChange={(e) => setAccessUrl(e.target.value)}
                          placeholder="https://…"
                        />
                      </label>
                      <label className="field">
                        Подсказка
                        <input
                          value={accessHint}
                          onChange={(e) => setAccessHint(e.target.value)}
                          placeholder="где лежит, 2FA…"
                        />
                      </label>
                    </div>
                  </details>
                  <div className="kb-edit__actions">
                    <button className="btn btn-primary" type="submit">
                      {editingAccessId ? "Сохранить доступ" : "Добавить доступ"}
                    </button>
                    {editingAccessId ? (
                      <button
                        className="btn btn-ghost"
                        type="button"
                        onClick={() => {
                          setEditingAccessId(null);
                          setAccessLabel("");
                          setAccessLogin("");
                          setAccessSecret("");
                          setAccessUrl("");
                          setAccessHint("");
                        }}
                      >
                        Отмена
                      </button>
                    ) : null}
                  </div>
                </form>
              </details>
            ) : null}
          </section>
        </>
      ) : null}
    </Shell>
  );
}
