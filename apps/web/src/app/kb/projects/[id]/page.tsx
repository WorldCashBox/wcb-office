"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Shell } from "@/components/Shell";
import { api, User } from "@/lib/api";
import { canEditKb, KIND_OPTIONS, kindLabel, ProjectDetail, resourceTypeLabel, roleLabel } from "@/lib/kb";

export default function ProjectDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = String(params.id || "");
  const editBtnRef = useRef<HTMLButtonElement>(null);
  const [user, setUser] = useState<User | null>(null);
  const [data, setData] = useState<ProjectDetail | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [name, setName] = useState("");
  const [kind, setKind] = useState("other");
  const [notes, setNotes] = useState("");

  const editable = canEditKb(user?.role);

  const load = useCallback(async () => {
    const [u, detail] = await Promise.all([
      api<User>("/api/v1/auth/me"),
      api<ProjectDetail>(`/api/v1/knowledge/projects/${id}`),
    ]);
    setUser(u);
    setData(detail);
  }, [id]);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [id, load]);

  useEffect(() => {
    const base = "Техкарты · WorldCashbox Офис";
    document.title = data?.name ? `${data.name} · ${base}` : base;
  }, [data?.name]);

  function flash(msg: string) {
    setStatus(msg);
    window.setTimeout(() => setStatus(""), 2200);
  }

  function beginEdit() {
    if (!data) return;
    setName(data.name);
    setKind(data.kind || "other");
    setNotes(data.notes || "");
    setConfirmDelete(false);
    setError("");
    setEditing(true);
  }

  function cancelEdit() {
    setEditing(false);
    requestAnimationFrame(() => editBtnRef.current?.focus());
  }

  async function onSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api(`/api/v1/knowledge/projects/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ name: name.trim(), kind, notes: notes.trim() }),
      });
      await load();
      setEditing(false);
      flash("Сохранено");
      requestAnimationFrame(() => editBtnRef.current?.focus());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function onDelete() {
    setError("");
    try {
      await api(`/api/v1/knowledge/projects/${id}`, { method: "DELETE" });
      router.push("/kb?tab=projects");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <Shell userName={user?.name}>
      <nav className="kb-crumb" aria-label="Навигация">
        <Link href="/kb?tab=projects">Техкарты</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{data?.name || "…"}</span>
      </nav>

      {!data && !error ? (
        <p className="empty-hint" aria-live="polite">
          Загрузка…
        </p>
      ) : null}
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

      {data ? (
        <>
          {!editing ? (
            <header className="kb-detail-head kb-detail-head--project">
              <div className="kb-detail-head__top">
                <h1 className="page-title">{data.name}</h1>
                {editable ? (
                  <div className="kb-detail-actions">
                    <button ref={editBtnRef} className="btn" type="button" onClick={beginEdit}>
                      Изменить
                    </button>
                    <button
                      className="btn btn-danger"
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                    >
                      Удалить
                    </button>
                  </div>
                ) : null}
              </div>
              <p className="kb-detail-meta">
                <span className="kb-entity-chip kb-entity-chip--project">{kindLabel(data.kind)}</span>
              </p>
              {data.notes ? (
                <details className="kb-details kb-mt">
                  <summary>Заметки</summary>
                  <div className="kb-details__body">
                    <p className="muted kb-notes">{data.notes}</p>
                  </div>
                </details>
              ) : null}
              {confirmDelete ? (
                <div className="kb-confirm" role="group" aria-label="Подтверждение удаления">
                  <p className="kb-confirm__text">Удалить проект «{data.name}»?</p>
                  <button className="btn btn-danger-solid" type="button" onClick={() => onDelete()}>
                    Удалить
                  </button>
                  <button className="btn btn-ghost" type="button" onClick={() => setConfirmDelete(false)}>
                    Отмена
                  </button>
                </div>
              ) : null}
            </header>
          ) : (
            <form className="kb-edit" onSubmit={onSave}>
              <p className="kb-edit-eyebrow">Правка проекта</p>
              <h1 className="page-title">{data.name}</h1>
              <div className="kb-edit__quick">
                <label className="field">
                  Название
                  <input value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
                </label>
                <label className="field">
                  Тип
                  <select value={kind} onChange={(e) => setKind(e.target.value)}>
                    {KIND_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <details className="kb-details">
                <summary>Заметки</summary>
                <div className="kb-details__body">
                  <label className="field">
                    Заметки
                    <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} />
                  </label>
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
            <h2 className="section-title">Ресурсы</h2>
            {data.resources.length === 0 ? <p className="empty-hint">Пусто.</p> : null}
            <ul className="kb-plain-list">
              {data.resources.map((r) => (
                <li key={r.id}>
                  <Link href={`/kb/resources/${r.id}`}>{r.name}</Link>
                  <span className="kb-plain-list__meta">{resourceTypeLabel(r.type)}</span>
                </li>
              ))}
            </ul>
          </section>

          {data.counterparties.length > 0 ? (
            <section className="kb-block">
              <h2 className="section-title">Контрагенты</h2>
              <ul className="kb-plain-list">
                {data.counterparties.map((c) => (
                  <li key={c.id}>
                    <Link href={`/kb/counterparties/${c.id}`}>{c.name}</Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {data.links.length > 0 ? (
            <section className="kb-block">
              <h2 className="section-title">Связи</h2>
              <ul className="kb-plain-list">
                {data.links.map((l) => (
                  <li key={l.id}>
                    <Link href={`/kb/resources/${l.resource_id}`}>{l.resource_name}</Link>
                    <span className="kb-plain-list__role">{roleLabel(l.role)}</span>
                    {l.counterparty_id ? (
                      <Link href={`/kb/counterparties/${l.counterparty_id}`}>
                        {l.counterparty_name || "контрагент"}
                      </Link>
                    ) : (
                      <span>{l.target_resource_name}</span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      ) : null}
    </Shell>
  );
}
