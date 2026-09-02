"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Shell } from "@/components/Shell";
import { EgoMap } from "@/components/kb/EgoMap";
import { PassportHead, PassportLinkList } from "@/components/kb/PassportHead";
import { ProjectStack } from "@/components/kb/ProjectStack";
import { api, User } from "@/lib/api";
import { kanbanFetch } from "@/lib/kanban/api";
import { BOARD_ID, type ProjectData } from "@/lib/kanban/types";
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
  roleLabel,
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
  const [selectedBoardIds, setSelectedBoardIds] = useState<string[]>([]);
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
    const [u, detail, g] = await Promise.all([
      api<User>("/api/v1/auth/me"),
      api<ProjectDetail>(`/api/v1/knowledge/projects/${id}`),
      api<GraphData>("/api/v1/knowledge/graph"),
    ]);
    setUser(u);
    setData(detail);
    setGraph(g);
    setSelectedBoardIds((detail.board_links || []).map((l) => l.id));

    try {
      const res = await kanbanFetch(`projects?boardId=${BOARD_ID}`);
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
      setSelectedBoardIds(saved.map((l) => l.id));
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

  function toggleBoardLink(boardId: string) {
    const next = selectedBoardIds.includes(boardId)
      ? selectedBoardIds.filter((x) => x !== boardId)
      : [...selectedBoardIds, boardId];
    setSelectedBoardIds(next);
    void saveBoardLinks(next);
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

  const dependedBy =
    data?.resources.map((r) => ({
      key: r.id,
      href: `/kb/resources/${r.id}`,
      text: r.name,
    })) || [];

  const statusChip = data
    ? `${scopeLabel(data.scope || "internal")}, ${kindLabel(data.kind)}, ${PROJECT_STATUS_LABELS[data.status] || data.status || "в работе"}`
    : "";

  return (
    <Shell userName={user?.name} title={data?.name}>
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
              chip={statusChip}
              actions={
                editable ? (
                  <>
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
              dependedBy={dependedBy.length ? <PassportLinkList items={dependedBy} /> : undefined}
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
            <form className="kb-edit" onSubmit={onSave}>
              <p className="kb-edit-eyebrow">Правка проекта</p>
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
            <h2 className="section-title">Стек</h2>
            <ProjectStack project={data} resources={data.resources} plain showHeader={false} />
          </section>

          <section className="kb-block">
            <h2 className="section-title">Проекты на доске</h2>
            {editable && boardProjects.length > 0 ? (
              <ul className="kb-link-pick" aria-label="Связанные проекты Задач">
                {boardProjects
                  .slice()
                  .sort((a, b) => a.title.localeCompare(b.title, "ru"))
                  .map((p) => (
                    <li key={p.id}>
                      <label className="kb-check">
                        <input
                          type="checkbox"
                          checked={selectedBoardIds.includes(p.id)}
                          disabled={savingBoardLinks}
                          onChange={() => toggleBoardLink(p.id)}
                        />
                        <span>{p.title}</span>
                      </label>
                      <Link className="kb-link-pick__open" href={`/tasks?project=${p.id}`}>
                        открыть
                      </Link>
                    </li>
                  ))}
              </ul>
            ) : (data.board_links || []).length > 0 ? (
              <ul className="kb-plain-list">
                {(data.board_links || []).map((l) => (
                  <li key={l.id}>
                    <Link href={`/tasks?project=${l.id}`}>{l.title}</Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="empty-hint">
                {editable
                  ? boardProjects.length === 0
                    ? "Нет проектов на доске или Задачи недоступны."
                    : "Не выбрано."
                  : "Не связано с проектами на доске."}
              </p>
            )}
          </section>

          {graph ? (
            <section className="kb-block">
              <h2 className="section-title">Связи рядом</h2>
              <EgoMap graph={graph} centerId={graphCenterId(id)} />
            </section>
          ) : null}

          {data.counterparties.length > 0 ? (
            <section className="kb-block">
              <h2 className="section-title">Площадки</h2>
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
              <h2 className="section-title">Все связи стека</h2>
              <ul className="kb-plain-list">
                {data.links.map((l) => (
                  <li key={l.id}>
                    <Link href={`/kb/resources/${l.resource_id}`}>{l.resource_name}</Link>
                    <span className="kb-plain-list__role">{roleLabel(l.role)}</span>
                    {l.counterparty_id ? (
                      <Link href={`/kb/counterparties/${l.counterparty_id}`}>
                        {l.counterparty_name || "площадка"}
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
