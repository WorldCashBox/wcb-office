"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import Link from "next/link";
import { useBoard } from "./BoardProvider";
import { CompactCrossLinks } from "@/components/kb/CompactCrossLinks";
import { api } from "@/lib/api";
import { PROJECT_STATUSES, type ProjectStatus } from "@/lib/kanban/types";
import {
  getCardProjectIds,
  isProjectArchived,
  normalizeProjectUrl,
  sortProjectsByOrder,
} from "@/lib/kanban/utils";
import type { KbProjectLink, Project } from "@/lib/kb";

type SaveState = "idle" | "saving" | "saved" | "error";

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function ProjectModal() {
  const {
    board,
    selectedProjectId,
    selectProject,
    updateProject,
    deleteProject,
    addProject,
    selectCard,
    setFilters,
  } = useBoard();

  const isNew = selectedProjectId === "__new__";
  const isManage = selectedProjectId === "__manage__";
  const project = useMemo(() => {
    if (!selectedProjectId || isNew || isManage) return null;
    return board.projects.find((p) => p.id === selectedProjectId) ?? null;
  }, [board.projects, selectedProjectId, isNew, isManage]);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [url, setUrl] = useState("");
  const [status, setStatus] = useState<ProjectStatus>("active");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [kbProjects, setKbProjects] = useState<Project[]>([]);
  const [kbLinkIds, setKbLinkIds] = useState<string[]>([]);
  const [savingKbLinks, setSavingKbLinks] = useState(false);
  const saveTimerRef = useRef<number | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!selectedProjectId) return;
    restoreFocusRef.current = document.activeElement as HTMLElement | null;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [selectedProjectId]);

  useEffect(() => {
    if (!selectedProjectId) return;
    const panel = panelRef.current;
    if (!panel) return;
    const focusables = panel.querySelectorAll<HTMLElement>(FOCUSABLE);
    focusables[0]?.focus();
  }, [selectedProjectId, isNew, isManage]);

  useEffect(() => {
    if (isNew) {
      setTitle("");
      setDescription("");
      setUrl("");
      setStatus("active");
      setConfirmDelete(false);
      setCreating(false);
      setCreateError(null);
      setKbLinkIds([]);
      return;
    }
    if (project) {
      setTitle(project.title);
      setDescription(project.description ?? "");
      setUrl(project.url ?? "");
      setStatus(project.status);
      setConfirmDelete(false);
    }
  }, [project, isNew, isManage]);

  useEffect(() => {
    if (!project) {
      setKbLinkIds([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const [catalog, links] = await Promise.all([
          api<Project[]>("/api/v1/knowledge/projects"),
          api<KbProjectLink[]>(`/api/v1/knowledge/board-projects/${project.id}/kb-links`),
        ]);
        if (cancelled) return;
        setKbProjects(catalog);
        setKbLinkIds(links.map((l) => l.id));
      } catch {
        if (!cancelled) {
          setKbProjects([]);
          setKbLinkIds([]);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [project?.id]);

  const linkedTasks = useMemo(() => {
    if (!project) return [];
    const rows: { id: string; title: string; columnTitle: string }[] = [];
    for (const col of board.columns) {
      for (const card of col.cards) {
        if (getCardProjectIds(card).includes(project.id)) {
          rows.push({ id: card.id, title: card.title, columnTitle: col.title });
        }
      }
    }
    return rows;
  }, [board.columns, project]);

  const stats = useMemo(() => {
    const byColumn = new Map<string, number>();
    for (const t of linkedTasks) {
      byColumn.set(t.columnTitle, (byColumn.get(t.columnTitle) ?? 0) + 1);
    }
    return byColumn;
  }, [linkedTasks]);

  const close = useCallback(() => {
    selectProject(null);
    window.setTimeout(() => restoreFocusRef.current?.focus(), 0);
  }, [selectProject]);

  useEffect(() => {
    if (!selectedProjectId) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedProjectId, close]);

  function onPanelKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Tab" || !panelRef.current) return;
    const focusables = [
      ...panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE),
    ].filter((el) => !el.hasAttribute("disabled") && el.offsetParent !== null);
    if (focusables.length === 0) return;
    const first = focusables[0]!;
    const last = focusables[focusables.length - 1]!;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  async function savePatch(patch: Parameters<typeof updateProject>[1]) {
    if (!project) return;
    setSaveState("saving");
    const ok = await updateProject(project.id, patch);
    setSaveState(ok ? "saved" : "error");
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => setSaveState("idle"), 1500);
  }

  async function handleCreate() {
    const trimmed = title.trim();
    if (!trimmed || creating) return;
    const normalizedUrl = normalizeProjectUrl(url);
    if (normalizedUrl) {
      try {
        new URL(normalizedUrl);
      } catch {
        setCreateError("Проверьте ссылку: нужен адрес вида https://example.com");
        return;
      }
    }
    setCreateError(null);
    setCreating(true);
    const id = await addProject({
      title: trimmed,
      description: description.trim() || null,
      url: normalizedUrl,
      status: "active",
    });
    setCreating(false);
    if (id) selectProject(id);
    else setCreateError("Не удалось создать проект");
  }

  async function handleArchiveToggle() {
    if (!project) return;
    const next: ProjectStatus = project.status === "done" ? "active" : "done";
    setStatus(next);
    await savePatch({ status: next });
  }

  async function handleDelete() {
    if (!project) return;
    await deleteProject(project.id);
    setConfirmDelete(false);
    selectProject("__manage__");
  }

  async function saveKbLinks(nextIds: string[]) {
    if (!project) return;
    setSavingKbLinks(true);
    try {
      const saved = await api<KbProjectLink[]>(
        `/api/v1/knowledge/board-projects/${project.id}/kb-links`,
        {
          method: "PUT",
          body: JSON.stringify({
            board_title: project.title,
            items: nextIds.map((id) => ({ id })),
          }),
        }
      );
      setKbLinkIds(saved.map((l) => l.id));
      setSaveState("saved");
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => setSaveState("idle"), 1500);
    } catch {
      setSaveState("error");
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => setSaveState("idle"), 1500);
    } finally {
      setSavingKbLinks(false);
    }
  }

  if (!selectedProjectId) return null;
  if (!isNew && !isManage && !project) return null;

  const managed = sortProjectsByOrder(board.projects);
  const taskCount = project?.taskCount ?? linkedTasks.length;
  const statusMeta = PROJECT_STATUSES[project?.status ?? status];

  return (
    <div
      className="board-modal-backdrop board-modal-backdrop--center"
      onClick={close}
      role="presentation"
    >
      <div
        ref={panelRef}
        className="board-modal board-modal--center"
        role="dialog"
        aria-modal="true"
        aria-labelledby="project-modal-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onPanelKeyDown}
      >
        <header className="board-modal__head">
          <div className="board-modal__head-main">
            {isManage ? (
              <h2 id="project-modal-title" className="board-modal__column">
                Проекты
              </h2>
            ) : isNew ? (
              <h2 id="project-modal-title" className="board-modal__column">
                Новый проект
              </h2>
            ) : (
              <>
                <p className="board-modal__column">Проект</p>
                <input
                  id="project-modal-title"
                  className="board-modal__title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onBlur={() => {
                    const t = title.trim();
                    if (project && t && t !== project.title) void savePatch({ title: t });
                    else if (project) setTitle(project.title);
                  }}
                  aria-label="Название проекта"
                />
              </>
            )}
          </div>
          <div className="board-modal__head-actions">
            {!isNew && !isManage ? (
              <span className="board-save" data-state={saveState} aria-live="polite">
                {saveState === "saving"
                  ? "Сохранение…"
                  : saveState === "saved"
                    ? "Сохранено"
                    : saveState === "error"
                      ? "Ошибка"
                      : ""}
              </span>
            ) : null}
            {!isNew && !isManage ? (
              <button
                type="button"
                className="btn-ghost"
                onClick={() => selectProject("__manage__")}
              >
                К списку
              </button>
            ) : null}
            <button
              type="button"
              className="board-modal__close"
              onClick={close}
              aria-label="Закрыть"
            >
              ×
            </button>
          </div>
        </header>

        <div className="board-modal__body board-modal__body--scroll">
          {isManage ? (
            <div className="board-modal__details">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => selectProject("__new__")}
              >
                Новый проект
              </button>
              {managed.length === 0 ? (
                <p className="muted">Пока нет проектов</p>
              ) : (
                <ul className="board-project-tasks">
                  {managed.map((p) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        className="board-project-task"
                        onClick={() => selectProject(p.id)}
                      >
                        <span className="board-project-task__title">
                          <span
                            className="board-project-chip__dot"
                            style={{ backgroundColor: p.color }}
                            aria-hidden
                          />
                          {p.title}
                          {isProjectArchived(p.status) ? (
                            <span className="muted"> · архив</span>
                          ) : null}
                        </span>
                        <span className="muted">{p.taskCount}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : isNew ? (
            <div className="board-modal__details">
              <label className="board-field">
                <span>Название</span>
                <input
                  className="input"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleCreate();
                    }
                  }}
                  autoFocus
                />
              </label>
              <label className="board-field">
                <span>Описание</span>
                <textarea
                  className="input"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={4}
                />
              </label>
              <label className="board-field">
                <span>Сайт / ссылка</span>
                <input
                  className="input"
                  value={url}
                  onChange={(e) => {
                    setUrl(e.target.value);
                    if (createError) setCreateError(null);
                  }}
                  placeholder="https://example.com"
                />
              </label>
              {createError ? <p className="muted" style={{ color: "#fca5a5" }}>{createError}</p> : null}
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleCreate()}
                disabled={!title.trim() || creating}
              >
                {creating ? "Создание…" : "Создать проект"}
              </button>
            </div>
          ) : project ? (
            <div className="board-modal__details">
              <div className="board-project-status-row">
                <span
                  className="board-project-status"
                  style={{ color: statusMeta.color, backgroundColor: statusMeta.bg }}
                >
                  <span
                    className="board-project-chip__dot"
                    style={{ backgroundColor: project.color }}
                    aria-hidden
                  />
                  {statusMeta.label}
                </span>
                <select
                  className="input board-project-status-select"
                  value={status}
                  onChange={(e) => {
                    const v = e.target.value as ProjectStatus;
                    setStatus(v);
                    void savePatch({ status: v });
                  }}
                  aria-label="Статус проекта"
                >
                  {(Object.keys(PROJECT_STATUSES) as ProjectStatus[]).map((s) => (
                    <option key={s} value={s}>
                      {PROJECT_STATUSES[s].label}
                    </option>
                  ))}
                </select>
              </div>

              {project.url ? (
                <a
                  href={project.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="board-project-link"
                >
                  {project.url.replace(/^https?:\/\//, "")}
                </a>
              ) : null}

              <label className="board-field">
                <span>Описание</span>
                <textarea
                  className="input"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  onBlur={() => {
                    if ((description || "") !== (project.description ?? "")) {
                      void savePatch({ description: description.trim() || null });
                    }
                  }}
                  rows={4}
                />
              </label>

              <label className="board-field">
                <span>Сайт / ссылка</span>
                <input
                  className="input"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  onBlur={() => {
                    const next = normalizeProjectUrl(url);
                    if (next !== (project.url ?? null)) {
                      setUrl(next ?? "");
                      void savePatch({ url: next });
                    }
                  }}
                  placeholder="https://example.com"
                />
              </label>

              <div>
                <p className="board-modal__section-title">В Базе</p>
                <CompactCrossLinks
                  linked={kbProjects
                    .filter((p) => kbLinkIds.includes(p.id))
                    .map((p) => ({
                      id: p.id,
                      label: p.name,
                      href: `/kb/projects/${p.id}`,
                    }))}
                  catalog={kbProjects.map((p) => ({
                    id: p.id,
                    label: p.name,
                    href: `/kb/projects/${p.id}`,
                  }))}
                  editable
                  saving={savingKbLinks}
                  emptyHint={
                    kbProjects.length === 0
                      ? "Нет проектов в Базе или нет доступа"
                      : "Не связано с Базой"
                  }
                  addLabel="Связать с Базой"
                  searchPlaceholder="Проект в Базе…"
                  onChange={(ids) => {
                    setKbLinkIds(ids);
                    void saveKbLinks(ids);
                  }}
                />
              </div>

              <div>
                <p className="board-modal__section-title">Задачи ({linkedTasks.length})</p>
                {stats.size > 0 ? (
                  <div className="board-project-stats">
                    {[...stats.entries()].map(([col, n]) => (
                      <span key={col} className="board-project-stat">
                        {col}: {n}
                      </span>
                    ))}
                  </div>
                ) : null}
                {linkedTasks.length === 0 ? (
                  <p className="muted">Пока нет привязанных задач</p>
                ) : (
                  <ul className="board-project-tasks">
                    {linkedTasks.map((t) => (
                      <li key={t.id}>
                        <button
                          type="button"
                          className="board-project-task"
                          onClick={() => {
                            close();
                            selectCard(t.id);
                          }}
                        >
                          <span className="board-project-task__title">{t.title}</span>
                          <span className="muted">{t.columnTitle}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <button
                  type="button"
                  className="btn-ghost board-project-show"
                  onClick={() => {
                    setFilters({ projectId: project.id });
                    close();
                  }}
                >
                  Показать на доске
                </button>
              </div>
            </div>
          ) : null}
        </div>

        {!isNew && project ? (
          <footer className="board-modal__foot board-modal__foot--split">
            <button type="button" className="btn-ghost" onClick={() => void handleArchiveToggle()}>
              {project.status === "done" ? "Восстановить" : "В архив"}
            </button>
            <div className="board-project-delete">
              {confirmDelete ? (
                <>
                  <p className="board-project-delete__hint">
                    {taskCount > 0
                      ? `Удалить навсегда? Связи с ${taskCount} задач(ами) снимутся, сами задачи останутся.`
                      : "Удалить проект навсегда?"}
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void handleDelete()}
                  >
                    Подтвердить
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => setConfirmDelete(false)}
                  >
                    Отмена
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="board-icon-btn is-danger board-modal__delete"
                  onClick={() => setConfirmDelete(true)}
                  aria-label="Удалить проект"
                  title="Удалить"
                >
                  ⌫
                </button>
              )}
            </div>
          </footer>
        ) : null}
      </div>
    </div>
  );
}
