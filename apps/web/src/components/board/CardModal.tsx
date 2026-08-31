"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useBoard } from "./BoardProvider";
import { CardComments } from "./CardComments";
import {
  MAX_ASSIGNEES,
  PRIORITIES,
  PRIORITY_DEFAULT,
  PRIORITY_LEVELS,
  type Priority,
} from "@/lib/kanban/types";
import { getCardProjectIds, initials } from "@/lib/kanban/utils";

type SaveState = "idle" | "saving" | "saved" | "error";
type CardTab = "details" | "discussion";

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function CardModal() {
  const {
    board,
    selectedCardId,
    selectCard,
    updateCard,
    deleteCard,
    addAssignee,
    removeAssignee,
    addSubtask,
    updateSubtask,
    deleteSubtask,
    uploadAttachment,
    deleteAttachment,
  } = useBoard();

  const found = useMemo(() => {
    if (!selectedCardId) return null;
    for (const col of board.columns) {
      const c = col.cards.find((x) => x.id === selectedCardId);
      if (c) return { card: c, column: col };
    }
    return null;
  }, [board.columns, selectedCardId]);

  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [priority, setPriority] = useState<Priority>(PRIORITY_DEFAULT);
  const [dueDate, setDueDate] = useState("");
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [subtaskInput, setSubtaskInput] = useState("");
  const [assigneeError, setAssigneeError] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [tab, setTab] = useState<CardTab>("details");
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const openedRef = useRef<string | null>(null);

  const close = useCallback(() => {
    selectCard(null);
  }, [selectCard]);

  useEffect(() => {
    if (!found) {
      openedRef.current = null;
      return;
    }
    const isNew = openedRef.current !== found.card.id;
    openedRef.current = found.card.id;
    setTitle(found.card.title);
    setDesc(found.card.description ?? "");
    setPriority(found.card.priority);
    setDueDate(found.card.dueDate ?? "");
    setProjectIds(getCardProjectIds(found.card));
    setSubtaskInput("");
    setAssigneeError("");
    setSaveState("idle");
    setConfirmDelete(false);
    setTab("details");
    if (isNew) {
      restoreFocusRef.current = document.activeElement as HTMLElement | null;
    }
  }, [found?.card.id]);

  useEffect(() => {
    if (!confirmDelete) return;
    const t = window.setTimeout(() => setConfirmDelete(false), 3000);
    return () => window.clearTimeout(t);
  }, [confirmDelete]);

  useEffect(() => {
    if (!found) return;
    const panel = panelRef.current;
    if (!panel) return;

    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        return;
      }
      if (e.key !== "Tab" || !panel) return;
      const nodes = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => !el.hasAttribute("disabled") && el.offsetParent !== null,
      );
      if (nodes.length === 0) return;
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }

    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      const restore = restoreFocusRef.current;
      if (restore && typeof restore.focus === "function") {
        window.setTimeout(() => restore.focus(), 0);
      }
    };
  }, [found, close]);

  const markSaved = useCallback((ok: boolean) => {
    setSaveState(ok ? "saved" : "error");
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => setSaveState("idle"), 2200);
  }, []);

  async function persist(
    patch: Partial<{
      title: string;
      description: string | null;
      priority: Priority;
      dueDate: string | null;
      projectIds: string[];
    }>,
  ) {
    if (!found) return;
    setSaveState("saving");
    const ok = await updateCard(found.card.id, patch);
    markSaved(ok);
  }

  function onTabKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    setTab((prev) => (prev === "details" ? "discussion" : "details"));
  }

  if (!found) return null;
  const { card, column } = found;
  const availableAssignees = board.users.filter(
    (u) => !card.assignees.some((a) => a.id === u.id),
  );
  const canAddAssignee = card.assignees.length < MAX_ASSIGNEES && availableAssignees.length > 0;

  return (
    <div className="board-modal-backdrop" onClick={close} role="presentation">
      <div
        ref={panelRef}
        className="board-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="board-card-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="board-modal__head">
          <div className="board-modal__head-main">
            <p className="board-modal__column">{column.title}</p>
            <input
              id="board-card-title"
              className="board-modal__title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => {
                const t = title.trim();
                if (t && t !== card.title) void persist({ title: t });
                else setTitle(card.title);
              }}
              aria-label="Название задачи"
            />
          </div>
          <div className="board-modal__head-actions">
            <span className="board-save" data-state={saveState} aria-live="polite">
              {saveState === "saving"
                ? "Сохранение…"
                : saveState === "saved"
                  ? "Сохранено"
                  : saveState === "error"
                    ? "Ошибка"
                    : ""}
            </span>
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

        <div
          className="board-modal__tabs"
          role="tablist"
          aria-label="Разделы карточки"
          onKeyDown={onTabKeyDown}
        >
          <button
            type="button"
            role="tab"
            id="board-tab-details"
            aria-selected={tab === "details"}
            aria-controls="board-panel-details"
            tabIndex={tab === "details" ? 0 : -1}
            className={tab === "details" ? "is-active" : undefined}
            onClick={() => setTab("details")}
          >
            Детали
          </button>
          <button
            type="button"
            role="tab"
            id="board-tab-discussion"
            aria-selected={tab === "discussion"}
            aria-controls="board-panel-discussion"
            tabIndex={tab === "discussion" ? 0 : -1}
            className={tab === "discussion" ? "is-active" : undefined}
            onClick={() => setTab("discussion")}
          >
            Обсуждение
          </button>
        </div>

        <div className="board-modal__body">
          {tab === "discussion" ? (
            <div
              role="tabpanel"
              id="board-panel-discussion"
              aria-labelledby="board-tab-discussion"
            >
              <CardComments cardId={card.id} />
            </div>
          ) : (
            <div
              role="tabpanel"
              id="board-panel-details"
              aria-labelledby="board-tab-details"
              className="board-modal__details"
            >
              <div className="board-meta-strip">
                <label className="board-field">
                  <span>Приоритет</span>
                  <select
                    className="input"
                    value={priority}
                    onChange={(e) => {
                      const p = Number(e.target.value) as Priority;
                      setPriority(p);
                      void persist({ priority: p });
                    }}
                  >
                    {PRIORITY_LEVELS.map((p) => (
                      <option key={p} value={p}>
                        {PRIORITIES[p].label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="board-field">
                  <span>Срок</span>
                  <input
                    type="date"
                    className="input"
                    value={dueDate}
                    onChange={(e) => {
                      setDueDate(e.target.value);
                      void persist({ dueDate: e.target.value || null });
                    }}
                  />
                </label>
              </div>

              <label className="board-field">
                <span>Описание</span>
                <textarea
                  className="input"
                  rows={4}
                  value={desc}
                  onChange={(e) => setDesc(e.target.value)}
                  onBlur={() => {
                    const next = desc.trim() || null;
                    if (next !== (card.description ?? null)) {
                      void persist({ description: next });
                    }
                  }}
                  placeholder="Зачем задача и что мешает…"
                />
              </label>

              <div className="board-field">
                <span>Ответственные</span>
                <div className="board-assignees">
                  {card.assignees.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      className="board-assignee"
                      onClick={() => void removeAssignee(card.id, a.id)}
                      aria-label={`Снять ${a.name}`}
                    >
                      <span className="board-avatar" style={{ background: a.avatarColor }}>
                        {initials(a.name)}
                      </span>
                      <span>{a.name}</span>
                      <span aria-hidden="true">×</span>
                    </button>
                  ))}
                  {canAddAssignee ? (
                    <select
                      className="input board-assignee-select"
                      value=""
                      aria-label="Добавить ответственного"
                      onChange={async (e) => {
                        const id = e.target.value;
                        e.target.value = "";
                        if (!id) return;
                        const ok = await addAssignee(card.id, id);
                        setAssigneeError(ok ? "" : `Максимум ${MAX_ASSIGNEES} ответственных`);
                      }}
                    >
                      <option value="">Добавить…</option>
                      {availableAssignees.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                  ) : null}
                </div>
                {assigneeError ? <p className="error">{assigneeError}</p> : null}
              </div>

              {board.projects.length > 0 ? (
                <div className="board-field">
                  <span>Проекты</span>
                  <div className="board-projects">
                    {projectIds.map((id) => {
                      const p = board.projects.find((x) => x.id === id);
                      if (!p) return null;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          className="board-project-tag"
                          style={{ backgroundColor: `${p.color}22`, color: p.color }}
                          onClick={() => {
                            const next = projectIds.filter((pid) => pid !== p.id);
                            setProjectIds(next);
                            void persist({ projectIds: next });
                          }}
                          aria-label={`Убрать проект «${p.title}»`}
                        >
                          <span>{p.title}</span>
                          <span aria-hidden="true">×</span>
                        </button>
                      );
                    })}
                    {board.projects.some((p) => !projectIds.includes(p.id)) ? (
                      <select
                        className="input board-assignee-select"
                        value=""
                        aria-label="Добавить проект"
                        onChange={(e) => {
                          const id = e.target.value;
                          e.target.value = "";
                          if (!id) return;
                          const next = [...projectIds, id];
                          setProjectIds(next);
                          void persist({ projectIds: next });
                        }}
                      >
                        <option value="">
                          {projectIds.length === 0 ? "Выбрать проект…" : "Добавить…"}
                        </option>
                        {board.projects
                          .filter((p) => !projectIds.includes(p.id))
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.title}
                            </option>
                          ))}
                      </select>
                    ) : null}
                  </div>
                </div>
              ) : null}

              <div className="board-field">
                <span>Подзадачи</span>
                <ul className="board-subtasks">
                  {card.subtasks.map((s) => (
                    <li key={s.id}>
                      <label className="board-check">
                        <input
                          type="checkbox"
                          checked={s.done}
                          onChange={(e) => void updateSubtask(s.id, { done: e.target.checked })}
                        />
                        <span className={s.done ? "is-done" : undefined}>{s.title}</span>
                      </label>
                      <button
                        type="button"
                        className="board-icon-btn"
                        aria-label="Удалить подзадачу"
                        onClick={() => void deleteSubtask(s.id)}
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="board-inline-actions">
                  <input
                    className="input"
                    value={subtaskInput}
                    onChange={(e) => setSubtaskInput(e.target.value)}
                    placeholder="Новая подзадача…"
                    aria-label="Новая подзадача"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        const t = subtaskInput.trim();
                        if (!t) return;
                        void addSubtask(card.id, t).then(() => setSubtaskInput(""));
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      const t = subtaskInput.trim();
                      if (!t) return;
                      void addSubtask(card.id, t).then(() => setSubtaskInput(""));
                    }}
                  >
                    Добавить
                  </button>
                </div>
              </div>

              <div className="board-field">
                <span>Файлы</span>
                <ul className="board-files">
                  {card.attachments.map((a) => (
                    <li key={a.id}>
                      <a
                        href={`/api/kanban/attachments/${a.id}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {a.originalName}
                      </a>
                      <button
                        type="button"
                        className="board-icon-btn"
                        aria-label={`Удалить файл «${a.originalName}»`}
                        onClick={() => void deleteAttachment(a.id)}
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
                <label className="board-file-input">
                  <span className="btn-ghost">Прикрепить файл</span>
                  <input
                    type="file"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void uploadAttachment(card.id, file);
                      e.target.value = "";
                    }}
                  />
                </label>
              </div>
            </div>
          )}
        </div>

        <footer className="board-modal__foot">
          {confirmDelete ? (
            <button
              type="button"
              className="btn btn-danger-solid"
              onClick={() => {
                void deleteCard(card.id);
                close();
              }}
            >
              Удалить задачу?
            </button>
          ) : (
            <button
              type="button"
              className="board-icon-btn is-danger board-modal__delete"
              onClick={() => setConfirmDelete(true)}
              aria-label="Удалить задачу"
              title="Удалить задачу"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m2 0v12a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V7h12zM10 11v6M14 11v6"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
