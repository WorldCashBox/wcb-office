"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Shell } from "@/components/Shell";
import { api, User } from "@/lib/api";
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

type PendingDelete =
  | { kind: "resource" }
  | { kind: "access"; id: string; label: string }
  | { kind: "link"; id: string }
  | null;

export default function ResourceDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = String(params.id || "");
  const editBtnRef = useRef<HTMLButtonElement>(null);
  const [user, setUser] = useState<User | null>(null);
  const [resource, setResource] = useState<Resource | null>(null);
  const [accesses, setAccesses] = useState<Access[]>([]);
  const [links, setLinks] = useState<LinkRow[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [counterparties, setCounterparties] = useState<Counterparty[]>([]);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [addingLink, setAddingLink] = useState(false);
  const [addingAccess, setAddingAccess] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete>(null);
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

  function flash(msg: string) {
    setStatus(msg);
    window.setTimeout(() => setStatus(""), 2200);
  }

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
    setPendingDelete(null);
    setError("");
    setEditing(true);
  }

  function cancelEdit() {
    setEditing(false);
    setError("");
    requestAnimationFrame(() => editBtnRef.current?.focus());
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
      flash("Сохранено");
      requestAnimationFrame(() => editBtnRef.current?.focus());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    setError("");
    try {
      if (pendingDelete.kind === "resource") {
        await api(`/api/v1/knowledge/resources/${id}`, { method: "DELETE" });
        router.push("/kb?tab=resources");
        return;
      }
      if (pendingDelete.kind === "access") {
        await api(`/api/v1/knowledge/accesses/${pendingDelete.id}`, { method: "DELETE" });
        flash("Доступ удалён");
      } else {
        await api(`/api/v1/knowledge/links/${pendingDelete.id}`, { method: "DELETE" });
        flash("Связь убрана");
      }
      setPendingDelete(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function reveal(accessId: string) {
    const data = await api<{ secret: string }>(`/api/v1/knowledge/accesses/${accessId}/secret`);
    setAccesses((prev) => prev.map((a) => (a.id === accessId ? { ...a, secret: data.secret } : a)));
  }

  function resetAccessForm() {
    setEditingAccessId(null);
    setAccessLabel("");
    setAccessLogin("");
    setAccessSecret("");
    setAccessUrl("");
    setAccessHint("");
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
      resetAccessForm();
      setAddingAccess(false);
      flash("Доступ добавлен");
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
      resetAccessForm();
      setAddingAccess(false);
      flash("Доступ сохранён");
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
    setAddingAccess(true);
    setPendingDelete(null);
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
      setAddingLink(false);
      flash("Связь добавлена");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const siteLabel =
    resource?.type === "panel" || resource?.type === "hosting" || resource?.type === "domain"
      ? "Кабинет"
      : "Сайт";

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
      {status ? (
        <p className="kb-status" role="status" aria-live="polite">
          {status}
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
            <header className="kb-detail-head kb-detail-head--resource">
              <div className="kb-detail-head__top">
                <h1 className="page-title">{resource.name}</h1>
                {editable ? (
                  <div className="kb-detail-actions">
                    <button ref={editBtnRef} className="btn" type="button" onClick={beginEdit}>
                      Изменить
                    </button>
                    <button
                      className="btn btn-danger"
                      type="button"
                      onClick={() => setPendingDelete({ kind: "resource" })}
                    >
                      Удалить
                    </button>
                  </div>
                ) : null}
              </div>
              <p className="kb-detail-meta">
                <span className="kb-entity-chip kb-entity-chip--resource">
                  {resourceTypeLabel(resource.type)}
                </span>
                {resource.project_id && resource.project_name ? (
                  <Link href={`/kb/projects/${resource.project_id}`}>{resource.project_name}</Link>
                ) : null}
                {resource.url ? (
                  <a href={resource.url} target="_blank" rel="noreferrer">
                    {siteLabel}
                  </a>
                ) : null}
              </p>
              {resource.notes ? (
                <details className="kb-details kb-mt">
                  <summary>Заметки</summary>
                  <div className="kb-details__body">
                    <p className="muted kb-notes">{resource.notes}</p>
                  </div>
                </details>
              ) : null}
              {pendingDelete?.kind === "resource" ? (
                <div className="kb-confirm" role="group" aria-label="Подтверждение удаления">
                  <p className="kb-confirm__text">Удалить ресурс «{resource.name}»?</p>
                  <button className="btn btn-danger-solid" type="button" onClick={() => confirmDelete()}>
                    Удалить
                  </button>
                  <button className="btn btn-ghost" type="button" onClick={() => setPendingDelete(null)}>
                    Отмена
                  </button>
                </div>
              ) : null}
            </header>
          ) : (
            <form className="kb-edit" onSubmit={onSave}>
              <p className="kb-edit-eyebrow">Правка ресурса</p>
              <h1 className="page-title">{resource.name}</h1>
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
                    <label className="kb-check">
                      <input
                        type="checkbox"
                        checked={isOurs}
                        onChange={(e) => setIsOurs(e.target.checked)}
                      />
                      наш ресурс
                    </label>
                  </div>
                </div>
              </details>

              <div className="kb-edit__actions">
                <button className="btn btn-primary" type="submit" disabled={saving} aria-busy={saving}>
                  {saving ? "Сохраняю…" : "Сохранить"}
                </button>
                <button className="btn btn-ghost" type="button" disabled={saving} onClick={cancelEdit}>
                  Отмена
                </button>
              </div>
            </form>
          )}

          <section className="kb-block">
            <div className="kb-section-head">
              <h2 className="section-title">Связи</h2>
              {editable && !addingLink ? (
                <button className="btn" type="button" onClick={() => setAddingLink(true)}>
                  Добавить
                </button>
              ) : null}
            </div>
            {links.length === 0 && !addingLink ? <p className="empty-hint">Нет связей.</p> : null}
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
                          onClick={() => setPendingDelete({ kind: "link", id: l.id })}
                        >
                          Убрать
                        </button>
                      </span>
                    ) : null}
                    {pendingDelete?.kind === "link" && pendingDelete.id === l.id ? (
                      <div className="kb-confirm" role="group">
                        <p className="kb-confirm__text">Убрать связь?</p>
                        <button
                          className="btn btn-danger-solid"
                          type="button"
                          onClick={() => confirmDelete()}
                        >
                          Убрать
                        </button>
                        <button
                          className="btn btn-ghost"
                          type="button"
                          onClick={() => setPendingDelete(null)}
                        >
                          Отмена
                        </button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {addingLink ? (
              <form className="kb-edit kb-mt" onSubmit={addLink}>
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
                    <select value={linkCpId} onChange={(e) => setLinkCpId(e.target.value)} required>
                      <option value="">—</option>
                      {counterparties.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="kb-edit__actions">
                  <button className="btn btn-primary" type="submit">
                    Добавить связь
                  </button>
                  <button
                    className="btn btn-ghost"
                    type="button"
                    onClick={() => {
                      setAddingLink(false);
                      setLinkCpId("");
                    }}
                  >
                    Отмена
                  </button>
                </div>
              </form>
            ) : null}
          </section>

          <section className="kb-block">
            <div className="kb-section-head">
              <h2 className="section-title">Доступы</h2>
              {editable && !addingAccess ? (
                <button
                  className="btn"
                  type="button"
                  onClick={() => {
                    resetAccessForm();
                    setAddingAccess(true);
                  }}
                >
                  Добавить
                </button>
              ) : null}
            </div>
            {accesses.length === 0 && !addingAccess ? <p className="empty-hint">Нет записей.</p> : null}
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
                        className="btn btn-primary"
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
                        onClick={() => setPendingDelete({ kind: "access", id: a.id, label: a.label })}
                      >
                        Удалить
                      </button>
                    </div>
                  ) : null}
                  {pendingDelete?.kind === "access" && pendingDelete.id === a.id ? (
                    <div className="kb-confirm" role="group">
                      <p className="kb-confirm__text">Удалить доступ «{a.label}»?</p>
                      <button
                        className="btn btn-danger-solid"
                        type="button"
                        onClick={() => confirmDelete()}
                      >
                        Удалить
                      </button>
                      <button
                        className="btn btn-ghost"
                        type="button"
                        onClick={() => setPendingDelete(null)}
                      >
                        Отмена
                      </button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>

            {addingAccess ? (
              <form
                className="kb-edit kb-mt"
                onSubmit={editingAccessId ? saveAccessEdit : addAccess}
              >
                <p className="kb-edit-eyebrow">
                  {editingAccessId ? "Правка доступа" : "Новый доступ"}
                </p>
                <div className="kb-add__row">
                  <label className="field">
                    Название
                    <input
                      value={accessLabel}
                      onChange={(e) => setAccessLabel(e.target.value)}
                      required
                      placeholder="Основной вход"
                      autoFocus
                    />
                  </label>
                  <label className="field">
                    Логин
                    <input value={accessLogin} onChange={(e) => setAccessLogin(e.target.value)} />
                  </label>
                </div>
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
                <div className="kb-edit__actions">
                  <button className="btn btn-primary" type="submit">
                    {editingAccessId ? "Сохранить доступ" : "Добавить доступ"}
                  </button>
                  <button
                    className="btn btn-ghost"
                    type="button"
                    onClick={() => {
                      resetAccessForm();
                      setAddingAccess(false);
                    }}
                  >
                    Отмена
                  </button>
                </div>
              </form>
            ) : null}
          </section>
        </>
      ) : null}
    </Shell>
  );
}
