"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Shell } from "@/components/Shell";
import { AccessCards } from "@/components/AccessCards";
import { EgoMap } from "@/components/kb/EgoMap";
import { EntityFiles } from "@/components/kb/EntityFiles";
import { KbIconButton } from "@/components/kb/KbIconButton";
import { PassportHead, PassportLinkList } from "@/components/kb/PassportHead";
import { RelationList } from "@/components/kb/RelationList";
import { api, User } from "@/lib/api";
import { canAccessDogfoodModule } from "@/lib/org-gates";
import {
  Access,
  canEditKb,
  canSeeSecrets,
  Counterparty,
  GraphData,
  linkTargetHref,
  linkTargetName,
  Project,
  relationVerb,
  Resource,
  ResourceLink,
  RESOURCE_TYPE_OPTIONS,
  resourceTypeLabel,
  resourceWriteBody,
  ROLE_OPTIONS,
} from "@/lib/kb";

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
  const [links, setLinks] = useState<ResourceLink[]>([]);
  const [graph, setGraph] = useState<GraphData | null>(null);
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
  const [summary, setSummary] = useState("");
  const [purpose, setPurpose] = useState("");
  const [notes, setNotes] = useState("");
  const [isOurs, setIsOurs] = useState(true);
  const [counterpartyId, setCounterpartyId] = useState("");
  const [stackOrder, setStackOrder] = useState(0);
  const [accessLabel, setAccessLabel] = useState("");
  const [accessLogin, setAccessLogin] = useState("");
  const [accessSecret, setAccessSecret] = useState("");
  const [accessUrl, setAccessUrl] = useState("");
  const [accessHint, setAccessHint] = useState("");
  const [linkRole, setLinkRole] = useState("hosted_at");
  const [linkCpId, setLinkCpId] = useState("");
  const [editingAccessId, setEditingAccessId] = useState<string | null>(null);

  const editable = canEditKb(user?.role);
  const secretsOk = canSeeSecrets(user?.role);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const u = await api<User>("/api/v1/auth/me");
      setUser(u);
      if (!canAccessDogfoodModule(u, "knowledge")) {
        setResource(null);
        return;
      }
      const [found, a, l, g] = await Promise.all([
        api<Resource>(`/api/v1/knowledge/resources/${id}`),
        api<Access[]>(`/api/v1/knowledge/resources/${id}/accesses`),
        api<ResourceLink[]>(`/api/v1/knowledge/resources/${id}/links`),
        api<GraphData>("/api/v1/knowledge/graph"),
      ]);
      setResource(found);
      setAccesses(a);
      setLinks(l);
      setGraph(g);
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
    const base = "База — WorldCashbox Офис";
    document.title = resource?.name ? `${resource.name} — ${base}` : base;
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
    setSummary(resource.summary || "");
    setPurpose(resource.purpose || "");
    setNotes(resource.notes || "");
    setIsOurs(resource.is_ours);
    setCounterpartyId(resource.counterparty_id || "");
    setStackOrder(resource.stack_order ?? 0);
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
        body: JSON.stringify(
          resourceWriteBody({
            name: name.trim(),
            type: typeVal,
            url: url.trim(),
            summary: summary.trim(),
            purpose: purpose.trim(),
            notes: notes.trim(),
            is_ours: isOurs,
            counterparty_id: counterpartyId || null,
            project_id: projectId || null,
            stack_order: stackOrder,
          })
        ),
      });
      setResource(updated);
      setEditing(false);
      flash("Сохранено");
      requestAnimationFrame(() => editBtnRef.current?.focus());
      await load();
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
        router.push("/kb");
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

  function hideSecret(accessId: string) {
    setAccesses((prev) => prev.map((a) => (a.id === accessId ? { ...a, secret: null } : a)));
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

  if (user && !canAccessDogfoodModule(user, "knowledge")) {
    return (
      <Shell userName={user.name} userModules={user.modules} userRole={user.role}>
        <div className="people-denied" role="status">
          <p className="people-denied__title">Только для WorldCash</p>
          <p className="people-denied__text">База знаний доступна только организации WorldCash.</p>
        </div>
      </Shell>
    );
  }

  return (
    <Shell userName={user?.name} userModules={user?.modules} userRole={user?.role} title={resource?.name}>
      <nav className="kb-crumb" aria-label="Навигация">
        <Link href="/kb">База</Link>
        <span aria-hidden="true">/</span>
        {resource?.project_id && resource.project_name ? (
          <>
            <Link href={`/kb/projects/${resource.project_id}`}>{resource.project_name}</Link>
            <span aria-hidden="true">/</span>
          </>
        ) : null}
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
            <PassportHead
              entity="resource"
              title={resource.name}
              metaLine={resourceTypeLabel(resource.type)}
              meta={
                <>
                  {resource.project_id && resource.project_name ? (
                    <Link href={`/kb/projects/${resource.project_id}`}>{resource.project_name}</Link>
                  ) : null}
                  {resource.url ? (
                    <a href={resource.url} target="_blank" rel="noreferrer">
                      {siteLabel}
                    </a>
                  ) : null}
                </>
              }
              actions={
                editable ? (
                  <>
                    <KbIconButton
                      ref={editBtnRef}
                      icon="edit"
                      label="Изменить"
                      onClick={beginEdit}
                    />
                    <KbIconButton
                      icon="delete"
                      label="Удалить"
                      danger
                      onClick={() => setPendingDelete({ kind: "resource" })}
                    />
                  </>
                ) : null
              }
              summary={resource.summary}
              purpose={resource.purpose}
              livesAt={
                (() => {
                  const placeRoles = new Set(["hosted_at", "registered_at", "dns_at", "account_of"]);
                  const placeLinks = links.filter((l) => placeRoles.has(l.role));
                  const items = [
                    ...(resource.project_id && resource.project_name
                      ? [
                          {
                            key: `proj-${resource.project_id}`,
                            href: `/kb/projects/${resource.project_id}`,
                            text: `проект ${resource.project_name}`,
                          },
                        ]
                      : []),
                    ...placeLinks.map((l) => ({
                      key: l.id,
                      href: linkTargetHref(l),
                      text: `${relationVerb(l.role)} ${linkTargetName(l)}`,
                    })),
                  ];
                  return items.length ? <PassportLinkList items={items} /> : undefined;
                })()
              }
              dependsOn={
                (() => {
                  const placeRoles = new Set(["hosted_at", "registered_at", "dns_at", "account_of"]);
                  const uses = links.filter((l) => l.role === "uses");
                  const other = links.filter((l) => !placeRoles.has(l.role) && l.role !== "uses");
                  const list = uses.length ? uses : other;
                  return list.length ? (
                    <PassportLinkList
                      items={list.map((l) => ({
                        key: `d-${l.id}`,
                        href: linkTargetHref(l),
                        text: `${relationVerb(l.role)} ${linkTargetName(l)}`,
                      }))}
                    />
                  ) : undefined;
                })()
              }
              notes={resource.notes}
              footer={
                pendingDelete?.kind === "resource" ? (
                  <div className="kb-confirm" role="group" aria-label="Подтверждение удаления">
                    <p className="kb-confirm__text">Удалить ресурс «{resource.name}»?</p>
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
                ) : null
              }
            />
          ) : (
            <form className="kb-edit kb-edit--inline" onSubmit={onSave}>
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
                <label className="field">
                  Порядок в стеке
                  <input
                    type="number"
                    value={stackOrder}
                    onChange={(e) => setStackOrder(Number(e.target.value) || 0)}
                  />
                </label>
              </div>
              <div className="kb-edit__quick">
                <label className="field">
                  Что это
                  <input value={summary} onChange={(e) => setSummary(e.target.value)} />
                </label>
                <label className="field">
                  Зачем
                  <input value={purpose} onChange={(e) => setPurpose(e.target.value)} />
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
                <KbIconButton
                  icon="plus"
                  label="Добавить связь"
                  onClick={() => setAddingLink(true)}
                />
              ) : null}
            </div>
            <RelationList
              links={links}
              subjectLabel={resourceTypeLabel(resource.type)}
              editable={editable}
              pendingDeleteId={pendingDelete?.kind === "link" ? pendingDelete.id : null}
              onAskDelete={(linkId) => setPendingDelete({ kind: "link", id: linkId })}
              onConfirmDelete={() => confirmDelete()}
              onCancelDelete={() => setPendingDelete(null)}
            />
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
                    Площадка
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

          <EntityFiles
            entityType="resource"
            entityId={id}
            editable={editable}
            onError={setError}
            onStatus={flash}
          />

          <section className="kb-block">
            <div className="kb-section-head">
              <h2 className="section-title">Доступы</h2>
              {secretsOk && !addingAccess ? (
                <KbIconButton
                  icon="plus"
                  label="Добавить доступ"
                  onClick={() => {
                    resetAccessForm();
                    setAddingAccess(true);
                  }}
                />
              ) : null}
            </div>
            {accesses.length === 0 && !addingAccess ? <p className="empty-hint">Нет записей.</p> : null}
            <AccessCards
              accesses={accesses}
              emptyHint=""
              editable={secretsOk}
              pendingDeleteId={pendingDelete?.kind === "access" ? pendingDelete.id : null}
              onReveal={reveal}
              onHide={hideSecret}
              onEdit={secretsOk ? startAccessEdit : undefined}
              onAskDelete={
                secretsOk
                  ? (a) => setPendingDelete({ kind: "access", id: a.id, label: a.label })
                  : undefined
              }
              onConfirmDelete={() => confirmDelete()}
              onCancelDelete={() => setPendingDelete(null)}
              onError={(msg) => setError(msg)}
            />

            {secretsOk && addingAccess ? (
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
                  {editingAccessId ? "Новый пароль (пусто: не менять)" : "Пароль / секрет"}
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

          {graph ? (
            <section className="kb-block">
              <h2 className="section-title">Связи рядом</h2>
              <EgoMap graph={graph} centerId={`resource:${id}`} />
            </section>
          ) : null}
        </>
      ) : null}
    </Shell>
  );
}
