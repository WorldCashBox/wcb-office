"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { KbIconButton } from "@/components/kb/KbIconButton";
import { RelationList } from "@/components/kb/RelationList";
import { api } from "@/lib/api";
import {
  Counterparty,
  Resource,
  ResourceLink,
  RESOURCE_TYPE_OPTIONS,
  ROLE_OPTIONS,
  resourceTypeLabel,
  resourceWriteBody,
} from "@/lib/kb";

type StackResource = Resource & { outbound_links?: ResourceLink[] };

type Props = {
  projectId: string;
  resources: StackResource[];
  editable: boolean;
  onChanged: () => Promise<void> | void;
  onError: (msg: string) => void;
  onStatus?: (msg: string) => void;
};

function nextStackOrder(resources: StackResource[]): number {
  if (!resources.length) return 0;
  return Math.max(...resources.map((r) => r.stack_order ?? 0)) + 1;
}

export function StackEditor({
  projectId,
  resources,
  editable,
  onChanged,
  onError,
  onStatus,
}: Props) {
  const sorted = useMemo(
    () =>
      [...resources].sort((a, b) => {
        const ao = a.stack_order ?? 0;
        const bo = b.stack_order ?? 0;
        if (ao !== bo) return ao - bo;
        return a.name.localeCompare(b.name, "ru");
      }),
    [resources]
  );

  const [busyId, setBusyId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [pendingUnlink, setPendingUnlink] = useState<string | null>(null);
  const [pendingLinkDelete, setPendingLinkDelete] = useState<string | null>(null);
  const [addingLinkFor, setAddingLinkFor] = useState<string | null>(null);
  const [linkRole, setLinkRole] = useState("hosted_at");
  const [linkCpId, setLinkCpId] = useState("");
  const [counterparties, setCounterparties] = useState<Counterparty[]>([]);

  const [panel, setPanel] = useState<"none" | "attach" | "create">("none");
  const [attachQ, setAttachQ] = useState("");
  const [attachHits, setAttachHits] = useState<Resource[]>([]);
  const [attachLoading, setAttachLoading] = useState(false);
  const [createName, setCreateName] = useState("");
  const [createType, setCreateType] = useState("site");
  const [createUrl, setCreateUrl] = useState("");
  const [savingCreate, setSavingCreate] = useState(false);

  useEffect(() => {
    if (!editable) return;
    api<Counterparty[]>("/api/v1/knowledge/counterparties")
      .then(setCounterparties)
      .catch(() => undefined);
  }, [editable]);

  const searchAttach = useCallback(
    async (q: string) => {
      setAttachLoading(true);
      try {
        const list = await api<Resource[]>(
          `/api/v1/knowledge/resources${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`
        );
        const inStack = new Set(resources.map((r) => r.id));
        setAttachHits(
          list
            .filter((r) => !inStack.has(r.id) && r.project_id !== projectId)
            .slice(0, 40)
        );
      } catch (e) {
        onError(e instanceof Error ? e.message : String(e));
      } finally {
        setAttachLoading(false);
      }
    },
    [onError, projectId, resources]
  );

  useEffect(() => {
    if (panel !== "attach") return;
    const t = window.setTimeout(() => {
      void searchAttach(attachQ);
    }, 220);
    return () => window.clearTimeout(t);
  }, [attachQ, panel, searchAttach]);

  async function patchResource(r: Resource, patch: Partial<ReturnType<typeof resourceWriteBody>>) {
    setBusyId(r.id);
    onError("");
    try {
      await api(`/api/v1/knowledge/resources/${r.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          ...resourceWriteBody(r),
          ...patch,
        }),
      });
      await onChanged();
      onStatus?.("Стек обновлён");
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  }

  async function move(index: number, dir: -1 | 1) {
    const other = index + dir;
    if (other < 0 || other >= sorted.length) return;
    const a = sorted[index];
    const b = sorted[other];
    setBusyId(a.id);
    onError("");
    try {
      const orderA = a.stack_order ?? index;
      const orderB = b.stack_order ?? other;
      await api(`/api/v1/knowledge/resources/${a.id}`, {
        method: "PATCH",
        body: JSON.stringify(resourceWriteBody({ ...a, stack_order: orderB })),
      });
      await api(`/api/v1/knowledge/resources/${b.id}`, {
        method: "PATCH",
        body: JSON.stringify(resourceWriteBody({ ...b, stack_order: orderA })),
      });
      await onChanged();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  }

  async function unlink(r: Resource) {
    await patchResource(r, { project_id: null });
    setPendingUnlink(null);
  }

  async function attach(r: Resource) {
    await patchResource(r, {
      project_id: projectId,
      stack_order: nextStackOrder(sorted),
    });
    setPanel("none");
    setAttachQ("");
  }

  async function createResource(e: FormEvent) {
    e.preventDefault();
    setSavingCreate(true);
    onError("");
    try {
      await api("/api/v1/knowledge/resources", {
        method: "POST",
        body: JSON.stringify(
          resourceWriteBody({
            name: createName.trim(),
            type: createType,
            url: createUrl.trim(),
            summary: "",
            purpose: "",
            notes: "",
            is_ours: true,
            counterparty_id: null,
            project_id: projectId,
            stack_order: nextStackOrder(sorted),
          })
        ),
      });
      setCreateName("");
      setCreateType("site");
      setCreateUrl("");
      setPanel("none");
      await onChanged();
      onStatus?.("Ресурс создан");
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingCreate(false);
    }
  }

  async function deleteLink(linkId: string) {
    setBusyId(linkId);
    onError("");
    try {
      await api(`/api/v1/knowledge/links/${linkId}`, { method: "DELETE" });
      setPendingLinkDelete(null);
      await onChanged();
      onStatus?.("Связь убрана");
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  }

  async function addLink(e: FormEvent, resourceId: string) {
    e.preventDefault();
    setBusyId(resourceId);
    onError("");
    try {
      await api(`/api/v1/knowledge/resources/${resourceId}/links`, {
        method: "POST",
        body: JSON.stringify({
          role: linkRole,
          counterparty_id: linkCpId || null,
          target_resource_id: null,
        }),
      });
      setAddingLinkFor(null);
      setLinkCpId("");
      await onChanged();
      onStatus?.("Связь добавлена");
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="kb-stack-editor">
      {editable ? (
        <div className="kb-stack-editor__toolbar">
          <KbIconButton
            icon="plus"
            label="Привязать ресурс"
            onClick={() => setPanel((p) => (p === "attach" ? "none" : "attach"))}
            aria-expanded={panel === "attach"}
          />
          <button
            className="btn btn-ghost"
            type="button"
            onClick={() => setPanel((p) => (p === "create" ? "none" : "create"))}
          >
            Новый ресурс
          </button>
        </div>
      ) : null}

      {panel === "attach" ? (
        <div className="kb-stack-editor__panel">
          <label className="field">
            Найти ресурс
            <input
              value={attachQ}
              onChange={(e) => setAttachQ(e.target.value)}
              placeholder="имя или url…"
              autoFocus
            />
          </label>
          {attachLoading ? <p className="empty-hint">Ищу…</p> : null}
          {!attachLoading && attachHits.length === 0 ? (
            <p className="empty-hint">Нет свободных ресурсов.</p>
          ) : null}
          <ul className="kb-stack-editor__hits">
            {attachHits.map((r) => (
              <li key={r.id}>
                <button type="button" className="kb-stack-editor__hit" onClick={() => void attach(r)}>
                  <span className="kb-stack-editor__hit-name">{r.name}</span>
                  <span className="kb-stack-editor__hit-meta">
                    {resourceTypeLabel(r.type)}
                    {r.project_name ? ` · ${r.project_name}` : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {panel === "create" ? (
        <form className="kb-stack-editor__panel" onSubmit={createResource}>
          <div className="kb-edit__quick">
            <label className="field">
              Название
              <input
                value={createName}
                onChange={(e) => setCreateName(e.target.value)}
                required
                autoFocus
              />
            </label>
            <label className="field">
              Тип
              <select value={createType} onChange={(e) => setCreateType(e.target.value)}>
                {RESOURCE_TYPE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              URL
              <input
                value={createUrl}
                onChange={(e) => setCreateUrl(e.target.value)}
                placeholder="https://…"
              />
            </label>
          </div>
          <div className="kb-edit__actions">
            <button className="btn btn-primary" type="submit" disabled={savingCreate}>
              {savingCreate ? "Создаю…" : "Создать в стеке"}
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => setPanel("none")}>
              Отмена
            </button>
          </div>
        </form>
      ) : null}

      {sorted.length === 0 ? (
        <p className="empty-hint">В стеке пока нет ресурсов.</p>
      ) : (
        <ul className="kb-stack-editor__list">
          {sorted.map((r, index) => {
            const open = r.url?.trim();
            const links = r.outbound_links || [];
            const expanded = expandedId === r.id;
            return (
              <li key={r.id} className="kb-stack-editor__item">
                <div className="kb-stack-editor__row">
                  {editable ? (
                    <div className="kb-stack-editor__order">
                      <KbIconButton
                        icon="up"
                        label="Выше"
                        disabled={index === 0 || busyId === r.id}
                        onClick={() => void move(index, -1)}
                      />
                      <KbIconButton
                        icon="down"
                        label="Ниже"
                        disabled={index === sorted.length - 1 || busyId === r.id}
                        onClick={() => void move(index, 1)}
                      />
                    </div>
                  ) : null}
                  <Link href={`/kb/resources/${r.id}`} className="kb-stack-editor__main">
                    <span className="kb-stack-editor__name">{r.name}</span>
                    <span className="kb-stack-editor__type">{resourceTypeLabel(r.type)}</span>
                  </Link>
                  <div className="kb-stack-editor__row-actions">
                    {open ? (
                      <a
                        className="kb-stack-editor__ext"
                        href={open}
                        target="_blank"
                        rel="noreferrer"
                        aria-label="Открыть"
                        title="Открыть"
                      >
                        ↗
                      </a>
                    ) : null}
                    <KbIconButton
                      icon="chevron"
                      label={expanded ? "Скрыть связи" : "Связи"}
                      className={expanded ? "is-open" : undefined}
                      aria-expanded={expanded}
                      onClick={() => setExpandedId(expanded ? null : r.id)}
                    />
                    {editable ? (
                      <KbIconButton
                        icon="unlink"
                        label="Отвязать от проекта"
                        danger
                        disabled={busyId === r.id}
                        onClick={() => setPendingUnlink(r.id)}
                      />
                    ) : null}
                  </div>
                </div>

                {pendingUnlink === r.id ? (
                  <div className="kb-confirm" role="group" aria-label="Подтверждение отвязки">
                    <p className="kb-confirm__text">Убрать «{r.name}» из стека?</p>
                    <button
                      className="btn btn-danger-solid"
                      type="button"
                      disabled={busyId === r.id}
                      onClick={() => void unlink(r)}
                    >
                      Отвязать
                    </button>
                    <button
                      className="btn btn-ghost"
                      type="button"
                      onClick={() => setPendingUnlink(null)}
                    >
                      Отмена
                    </button>
                  </div>
                ) : null}

                {expanded ? (
                  <div className="kb-stack-editor__links">
                    <div className="kb-section-head">
                      <h3 className="kb-stack-editor__links-title">Связи</h3>
                      {editable && addingLinkFor !== r.id ? (
                        <KbIconButton
                          icon="plus"
                          label="Добавить связь"
                          onClick={() => {
                            setAddingLinkFor(r.id);
                            setLinkRole("hosted_at");
                            setLinkCpId("");
                          }}
                        />
                      ) : null}
                    </div>
                    <RelationList
                      links={links}
                      subjectLabel={resourceTypeLabel(r.type)}
                      editable={editable}
                      pendingDeleteId={pendingLinkDelete}
                      onAskDelete={(linkId) => setPendingLinkDelete(linkId)}
                      onConfirmDelete={() => {
                        if (pendingLinkDelete) void deleteLink(pendingLinkDelete);
                      }}
                      onCancelDelete={() => setPendingLinkDelete(null)}
                    />
                    {addingLinkFor === r.id ? (
                      <form className="kb-edit kb-mt" onSubmit={(e) => void addLink(e, r.id)}>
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
                        <div className="kb-edit__actions">
                          <button className="btn btn-primary" type="submit" disabled={busyId === r.id}>
                            Добавить связь
                          </button>
                          <button
                            className="btn btn-ghost"
                            type="button"
                            onClick={() => setAddingLinkFor(null)}
                          >
                            Отмена
                          </button>
                        </div>
                      </form>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
