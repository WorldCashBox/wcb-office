"use client";

import { useState, useRef, useEffect } from "react";
import { useDroppable } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { isSentColumnId, type ColumnData } from "@/lib/tasks/types";
import { useBoard } from "./BoardProvider";
import { Card } from "./Card";
import { cn } from "@/lib/tasks/utils";

type ColumnProps = {
  column: ColumnData;
  columnHandleProps?: Record<string, unknown>;
};

export function Column({ column, columnHandleProps }: ColumnProps) {
  const {
    board,
    visibleCardsByColumn,
    hasActiveFilters,
    resetFilters,
    addCard,
    renameColumn,
    deleteColumn,
    filters,
    openCreate,
  } = useBoard();
  const cards = visibleCardsByColumn(column.id);
  const totalInColumn = board.columns.find((c) => c.id === column.id)?.cards.length ?? 0;
  const filteredOut = hasActiveFilters && cards.length === 0 && totalInColumn > 0;
  const countLabel =
    hasActiveFilters && totalInColumn !== cards.length
      ? `${cards.length}/${totalInColumn}`
      : String(cards.length);

  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(column.title);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  const isSent = isSentColumnId(column.id);
  const { setNodeRef, isOver } = useDroppable({
    disabled: isSent,
    id: `column-${column.id}`,
    data: { type: "column", columnId: column.id },
  });

  useEffect(() => {
    if (adding) inputRef.current?.focus();
  }, [adding]);

  useEffect(() => {
    if (editingTitle) {
      titleRef.current?.focus();
      titleRef.current?.select();
    }
  }, [editingTitle]);

  useEffect(() => {
    if (!confirmDelete) return;
    const t = setTimeout(() => setConfirmDelete(false), 3000);
    return () => clearTimeout(t);
  }, [confirmDelete]);

  async function handleAdd() {
    if (saving) return;
    const title = newTitle.trim();
    if (!title) {
      setAdding(false);
      setNewTitle("");
      return;
    }
    const projectIds =
      filters.projectId && filters.projectId !== "__none__" ? [filters.projectId] : [];
    setSaving(true);
    try {
      await addCard(column.id, title, projectIds);
      setNewTitle("");
      inputRef.current?.focus();
    } catch {
      inputRef.current?.focus();
    } finally {
      setSaving(false);
    }
  }

  function commitTitle() {
    const t = titleDraft.trim();
    setEditingTitle(false);
    if (t && t !== column.title) {
      void renameColumn(column.id, t);
    } else {
      setTitleDraft(column.title);
    }
  }

  return (
    <div className="board-column">
      <div
        className="board-column__inner"
        style={column.color ? { borderTopColor: column.color, borderTopWidth: 2 } : undefined}
      >
        <div className="board-column__head">
          <button
            type="button"
            {...columnHandleProps}
            className="board-icon-btn"
            aria-label={`Перетащить колонку «${column.title}»`}
          >
            ⋮⋮
          </button>
          {editingTitle ? (
            <input
              ref={titleRef}
              className="input board-column__title-input"
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitTitle();
                if (e.key === "Escape") {
                  setTitleDraft(column.title);
                  setEditingTitle(false);
                }
              }}
            />
          ) : isSent ? (
            <h3 className="board-column__title">{column.title}</h3>
          ) : (
            <>
              <h3
                className="board-column__title"
                onDoubleClick={() => {
                  setTitleDraft(column.title);
                  setEditingTitle(true);
                }}
                title="Двойной клик переименовывает"
              >
                {column.title}
              </h3>
              <button
                type="button"
                className="board-icon-btn"
                onClick={() => {
                  setTitleDraft(column.title);
                  setEditingTitle(true);
                }}
                aria-label={`Переименовать колонку «${column.title}»`}
              >
                ✎
              </button>
            </>
          )}
          <span className="board-column__count">{countLabel}</span>
          {isSent ? null : confirmDelete ? (
            <button
              type="button"
              className="board-icon-btn is-danger"
              onClick={() => void deleteColumn(column.id)}
              aria-label="Подтвердить удаление"
            >
              ✓
            </button>
          ) : (
            <button
              type="button"
              className="board-icon-btn"
              onClick={() => setConfirmDelete(true)}
              aria-label="Удалить колонку"
            >
              ×
            </button>
          )}
        </div>

        <div ref={setNodeRef} className={cn("board-column__cards", isOver && "is-over")}>
          <SortableContext items={cards.map((c) => c.id)} strategy={verticalListSortingStrategy}>
            <div className="board-column__stack">
              {cards.map((card) => (
                <Card key={card.id} card={card} />
              ))}
              {filteredOut ? (
                <div className="board-empty">
                  <p>Ничего не найдено</p>
                  <button type="button" className="btn-ghost" onClick={resetFilters}>
                    Сбросить фильтры
                  </button>
                </div>
              ) : cards.length === 0 ? (
                <div className="board-empty">Перетащите карточку сюда</div>
              ) : null}
            </div>
          </SortableContext>
        </div>

        <div className="board-column__foot">
          {adding ? (
            <div className="board-inline-form">
              <textarea
                ref={inputRef}
                className="input"
                readOnly={saving}
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void handleAdd();
                  }
                  if (!saving && e.key === "Escape") {
                    setAdding(false);
                    setNewTitle("");
                  }
                }}
                placeholder="Название задачи…"
                rows={2}
              />
              <div className="board-inline-actions">
                <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void handleAdd()}>
                  Добавить
                </button>
                <button type="button" className="btn-ghost" disabled={saving} onClick={() => {
                  openCreate({ kind: "task", columnId: column.id, title: newTitle });
                  setAdding(false);
                  setNewTitle("");
                }}>Подробнее</button>
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={saving}
                  onClick={() => {
                    setAdding(false);
                    setNewTitle("");
                  }}
                >
                  Отмена
                </button>
              </div>
            </div>
          ) : isSent ? null : (
            <button type="button" className="board-add-card" onClick={() => setAdding(true)}
              aria-label={`Добавить задачу в колонку «${column.title}»`}>+</button>
          )}
        </div>
      </div>
    </div>
  );
}
