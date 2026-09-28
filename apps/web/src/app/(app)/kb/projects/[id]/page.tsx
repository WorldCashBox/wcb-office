"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Shell } from "@/components/Shell";
import { CompactCrossLinks } from "@/components/kb/CompactCrossLinks";
import { EgoMap } from "@/components/kb/EgoMap";
import { EntityFiles } from "@/components/kb/EntityFiles";
import { KbIconButton } from "@/components/kb/KbIconButton";
import { PassportHead, PassportLinkList } from "@/components/kb/PassportHead";
import { StackEditor } from "@/components/kb/StackEditor";
import { api, User } from "@/lib/api";
import { canAccessDogfoodModule } from "@/lib/org-gates";
import { tasksFetch } from "@/lib/tasks/api";
import { type ProjectData } from "@/lib/tasks/types";
import {
  canEditKb,
  GraphData,
  KIND_OPTIONS,
  kindLabel,
  SCOPE_OPTIONS,
  scopeLabel,
  linkTargetHref,
  linkTargetName,
  PROJECT_STATUS_LABELS,
  PROJECT_STATUS_OPTIONS,
  ProjectDetail,
  relationVerb,
} from "@/lib/kb";

function graphCenterId(id: string) {
  return `project:${id}`;
}

export default function ProjectDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = String(params.id || "");
  const editBtnRef = useRef<HTMLButtonElement>(null);
  const [user, setUser] = useState<User | null>(null);
  const [data, setData] = useState<ProjectDetail | null>(null);
  const [graph, setGraph] = useState<GraphData | null>(null);
  const [boardProjects, setBoardProjects] = useState<ProjectData[]>([]);
  const [savingBoardLinks, setSavingBoardLinks] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [name, setName] = useState("");
  const [kind, setKind] = useState("other");
  const [scope, setScope] = useState("internal");
  const [projectStatus, setProjectStatus] = useState("active");
  const [summary, setSummary] = useState("");
  const [purpose, setPurpose] = useState("");
  const [notes, setNotes] = useState("");
  const [manager, setManager] = useState("");
  const [executor, setExecutor] = useState("");
  const [repoUrl, setRepoUrl] = useState("");
  const [chatUrl, setChatUrl] = useState("");

  const editable = canEditKb(user?.role);

  const load = useCallback(async () => {
    const u = await api<User>("/api/v1/auth/me");
    setUser(u);
    if (!canAccessDogfoodModule(u, "knowledge")) {
      setData(null);
      return;
    }
    const [detail, g] = await Promise.all([
      api<ProjectDetail>(`/api/v1/knowledge/projects/${id}`),
      api<GraphData>("/api/v1/knowledge/graph"),
    ]);
    setData(detail);
    setGraph(g);

    try {
      const boardRes = await tasksFetch("boards/current");
      if (!boardRes.ok) return;
      const board = (await boardRes.json()) as { id?: string };
      if (!board?.id) return;
      const res = await tasksFetch(`projects?boardId=${board.id}`);
      if (res.ok) {
        const list = (await res.json()) as ProjectData[];
        setBoardProjects(Array.isArray(list) ? list : []);
      }
    } catch {
      /* board list is optional on KB page */
    }
  }, [id]);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [id, load]);

  useEffect(() => {
    const base = "База — WorldCashbox Офис";
    document.title = data?.name ? `${data.name} — ${base}` : base;
  }, [data?.name]);

  function flash(msg: string) {
    setStatus(msg);
    window.setTimeout(() => setStatus(""), 2200);
  }

  function beginEdit() {
    if (!data) return;
    setName(data.name);
    setKind(data.kind || "other");
    setScope(data.scope || "internal");
    setProjectStatus(data.status || "active");
    setSummary(data.summary || "");
    setPurpose(data.purpose || "");
    setNotes(data.notes || "");
    setManager(data.manager || "");
    setExecutor(data.executor || "");
    setRepoUrl(data.repo_url || "");
    setChatUrl(data.chat_url || "");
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
        body: JSON.stringify({
          name: name.trim(),
          kind,
          scope,
          status: projectStatus,
          summary: summary.trim(),
          purpose: purpose.trim(),
          notes: notes.trim(),
          manager: manager.trim(),
          executor: executor.trim(),
          repo_url: repoUrl.trim(),
          chat_url: chatUrl.trim(),
        }),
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
      router.push("/kb?tab=stacks");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function saveBoardLinks(nextIds: string[]) {
    if (!editable) return;
    setSavingBoardLinks(true);
    setError("");
    try {
      const byId = new Map(boardProjects.map((p) => [p.id, p]));
      const fromDetail = new Map((data?.board_links || []).map((l) => [l.id, l.title]));
      const items = nextIds.map((bid) => ({
        id: bid,
        title: byId.get(bid)?.title || fromDetail.get(bid) || bid,
      }));
      const saved = await api<{ id: string; title: string }[]>(
        `/api/v1/knowledge/projects/${id}/board-links`,
        {
          method: "PUT",
          body: JSON.stringify({ items }),
        }
      );
      setData((prev) => (prev ? { ...prev, board_links: saved } : prev));
      const g = await api<GraphData>("/api/v1/knowledge/graph");
      setGraph(g);
      flash("Связи с доской сохранены");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingBoardLinks(false);
    }
  }

  const livesAt =
    data?.counterparties.map((c) => ({
      key: c.id,
      href: `/kb/counterparties/${c.id}`,
      text: c.name,
    })) || [];

  const dependsOn =
    data?.links.map((l) => ({
      key: l.id,
      href: linkTargetHref(l),
      text: `${relationVerb(l.role)} ${linkTargetName(l)}`,
    })) || [];

  const metaLine = data
    ? [
        scopeLabel(data.scope || "internal"),
        kindLabel(data.kind),
        PROJECT_STATUS_LABELS[data.status] || data.status || "в работе",
      ].join(" · ")
    : "";

  return (
    <Shell userName={user?.name} userModules={user?.modules} userRole={user?.role} title={data?.name}>
      {user && !canAccessDogfoodModule(user, "knowledge") ? (
        <div className="people-denied" role="status">
          <p className="people-denied__title">Только для WorldCash</p>
          <p className="people-denied__text">База знаний доступна только организации WorldCash.</p>
        </div>
      ) : (
      <>
      <nav className="kb-crumb" aria-label="Навигация">
        <Link href="/kb">База</Link>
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
            <PassportHead
              entity="project"
              title={data.name}
              metaLine={metaLine}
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
                      onClick={() => setConfirmDelete(true)}
                    />
                  </>
                ) : null
              }
              summary={data.summary}
              purpose={data.purpose}
              manager={data.manager}
              executor={data.executor}
              repoUrl={data.repo_url}
              chatUrl={data.chat_url}
              livesAt={livesAt.length ? <PassportLinkList items={livesAt} /> : undefined}
              dependsOn={dependsOn.length ? <PassportLinkList items={dependsOn} /> : undefined}
              notes={data.notes}
              footer={
                confirmDelete ? (
                  <div className="kb-confirm" role="group" aria-label="Подтверждение удаления">
                    <p className="kb-confirm__text">Удалить проект «{data.name}»?</p>
                    <button className="btn btn-danger-solid" type="button" onClick={() => onDelete()}>
                      Удалить
                    </button>
                    <button
                      className="btn btn-ghost"
                      type="button"
                      onClick={() => setConfirmDelete(false)}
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
                  <select value={kind} onChange={(e) => setKind(e.target.value)}>
                    {KIND_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Раздел
                  <select value={scope} onChange={(e) => setScope(e.target.value)}>
                    {SCOPE_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Статус
                  <select value={projectStatus} onChange={(e) => setProjectStatus(e.target.value)}>
                    {PROJECT_STATUS_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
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
              <div className="kb-edit__quick">
                <label className="field">
                  Менеджер
                  <input value={manager} onChange={(e) => setManager(e.target.value)} />
                </label>
                <label className="field">
                  Исполнитель
                  <input value={executor} onChange={(e) => setExecutor(e.target.value)} />
                </label>
              </div>
              <div className="kb-edit__quick">
                <label className="field">
                  Git
                  <input
                    value={repoUrl}
                    onChange={(e) => setRepoUrl(e.target.value)}
                    placeholder="https://github.com/…"
                  />
                </label>
                <label className="field">
                  Чат
                  <input
                    value={chatUrl}
                    onChange={(e) => setChatUrl(e.target.value)}
                    placeholder="max:chat:… / ссылка"
                  />
                </label>
              </div>
              <details className="kb-details">
                <summary>Заметки</summary>
                <div className="kb-details__body">
                  <label className="field">
                    Заметки
                    <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={8} />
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
            <div className="kb-section-head">
              <h2 className="section-title">Стек</h2>
            </div>
            <StackEditor
              projectId={id}
              resources={data.resources}
              editable={editable}
              onChanged={load}
              onError={setError}
              onStatus={flash}
            />
          </section>

          <EntityFiles
            entityType="project"
            entityId={id}
            editable={editable}
            onError={setError}
            onStatus={flash}
          />

          <section className="kb-block">
            <h2 className="section-title">На доске Задач</h2>
            <CompactCrossLinks
              linked={(data.board_links || []).map((l) => ({
                id: l.id,
                label: l.title,
                href: `/tasks?project=${l.id}`,
              }))}
              catalog={boardProjects.map((p) => ({
                id: p.id,
                label: p.title,
                href: `/tasks?project=${p.id}`,
              }))}
              editable={editable}
              saving={savingBoardLinks}
              emptyHint={
                editable
                  ? boardProjects.length === 0
                    ? "Нет проектов на доске или Задачи недоступны."
                    : "Не связано с проектами на доске."
                  : "Не связано с проектами на доске."
              }
              addLabel="Связать с доской"
              searchPlaceholder="Проект на доске…"
              onChange={(ids) => {
                void saveBoardLinks(ids);
              }}
            />
          </section>

          {graph ? (
            <section className="kb-block">
              <h2 className="section-title">Связи рядом</h2>
              <EgoMap graph={graph} centerId={graphCenterId(id)} />
            </section>
          ) : null}
        </>
      ) : null}
      </>
      )}
    </Shell>
  );
}
