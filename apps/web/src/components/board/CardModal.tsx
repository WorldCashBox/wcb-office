"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  const titleRef = useRef<HTMLInputElement>(null);
  const saveTimerRef = useRef<number | null>(null);
  const openedRef = useRef<string | null>(null);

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
    if (isNew) window.setTimeout(() => titleRef.current?.focus(), 50);
  }, [found?.card.id]);

  useEffect(() => {
    if (!confirmDelete) return;
    const t = window.setTimeout(() => setConfirmDelete(false), 3000);
    return () => window.clearTimeout(t);
  }, [confirmDelete]);

  useEffect(() => {
    if (!found) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") selectCard(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [found, selectCard]);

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

  if (!found) return null;
  const { card, column } = found;

  return (
    <div className="board-modal-backdrop" onClick={() => selectCard(null)} role="presentation">
      <div
        className="board-modal"
        role="dialog"
        aria-modal="true"
        aria-label={card.title}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="board-modal__head">
          <div>
            <p className="muted">{column.title}</p>
            <input
              ref={titleRef}
              className="board-modal__title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => {
                const t = title.trim();
                if (t && t !== card.title) void persist({ title: t });
                else setTitle(card.title);
              }}
            />
          </div>
          <div className="board-modal__head-actions">
            <span className="board-save" data-state={saveState}>
              {saveState === "saving"
                ? "Сохранение…"
                : saveState === "saved"
                  ? "Сохранено"
                  : saveState === "error"
                    ? "Ошибка"
                    : ""}
            </span>
            {confirmDelete ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  void deleteCard(card.id);
                  selectCard(null);
                }}
              >
                Удалить?
              </button>
            ) : (
              <button type="button" className="btn-ghost" onClick={() => setConfirmDelete(true)}>
                Удалить
              </button>
            )}
            <button type="button" className="btn-ghost" onClick={() => selectCard(null)} aria-label="Закрыть">
              ×
            </button>
          </div>
        </header>

        <div className="board-modal__tabs">
          <button
            type="button"
            className={tab === "details" ? "is-active" : undefined}
            onClick={() => setTab("details")}
          >
            Детали
          </button>
          <button
            type="button"
            className={tab === "discussion" ? "is-active" : undefined}
            onClick={() => setTab("discussion")}
          >
            Обсуждение
          </button>
        </div>

        <div className="board-modal__body">
          {tab === "discussion" ? (
            <CardComments cardId={card.id} />
          ) : (
            <>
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

              <div className="board-field-row">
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

              <div className="board-field">
                <span>Проекты</span>
                <div className="board-project-checks">
                  {board.projects.map((p) => {
                    const on = projectIds.includes(p.id);
                    return (
                      <label key={p.id} className="board-check">
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() => {
                            const next = on
                              ? projectIds.filter((id) => id !== p.id)
                              : [...projectIds, p.id];
                            setProjectIds(next);
                            void persist({ projectIds: next });
                          }}
                        />
                        <span style={{ color: p.color }}>{p.title}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="board-field">
                <span>Ответственные</span>
                <div className="board-assignees">
                  {card.assignees.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      className="board-assignee"
                      onClick={() => void removeAssignee(card.id, a.id)}
                      title="Снять"
                    >
                      <span className="board-avatar" style={{ background: a.avatarColor }}>
                        {initials(a.name)}
                      </span>
                      {a.name} ×
                    </button>
                  ))}
                  {card.assignees.length < MAX_ASSIGNEES
                    ? board.users
                        .filter((u) => !card.assignees.some((a) => a.id === u.id))
                        .map((u) => (
                          <button
                            key={u.id}
                            type="button"
                            className="btn-ghost"
                            onClick={async () => {
                              const ok = await addAssignee(card.id, u.id);
                              setAssigneeError(ok ? "" : "Максимум 2 ответственных");
                            }}
                          >
                            + {u.name}
                          </button>
                        ))
                    : null}
                </div>
                {assigneeError ? <p className="error">{assigneeError}</p> : null}
              </div>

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
                        onClick={() => void deleteAttachment(a.id)}
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
                <input
                  type="file"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void uploadAttachment(card.id, file);
                    e.target.value = "";
                  }}
                />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
