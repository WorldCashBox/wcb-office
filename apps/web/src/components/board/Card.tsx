"use client";

import { formatEstimate } from "@/lib/tasks/estimate";
import { useEffect, useRef, type CSSProperties } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { CardData } from "@/lib/tasks/types";
import { PRIORITIES } from "@/lib/tasks/types";
import {
  cn,
  formatDueDate,
  dueState,
  getCardProjectIds,
  initials,
} from "@/lib/tasks/utils";
import { useBoard } from "./BoardProvider";

export function Card({ card, overlay = false }: { card: CardData; overlay?: boolean }) {
  const { board, selectCard, selectedCardId } = useBoard();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: card.id,
    data: { type: "card", card },
    disabled: overlay || !!card.foreign,
  });

  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
  };

  const doneCount = card.subtasks.filter((s) => s.done).length;
  const total = card.subtasks.length;
  const priorityMeta = PRIORITIES[card.priority];
  const cardProjects = getCardProjectIds(card)
    .map((id) => board.projects.find((p) => p.id === id))
    .filter(Boolean) as { id: string; title: string; color: string }[];
  const wasDraggingRef = useRef(false);
  const due = dueState(card.dueDate);
  const dueLabel = formatDueDate(card.dueDate);
  const priorityWord = priorityMeta.label.split(" — ")[1] ?? "";

  useEffect(() => {
    if (isDragging) wasDraggingRef.current = true;
  }, [isDragging]);

  useEffect(() => {
    if (!isDragging && wasDraggingRef.current) {
      const t = window.setTimeout(() => {
        wasDraggingRef.current = false;
      }, 0);
      return () => window.clearTimeout(t);
    }
  }, [isDragging]);

  function openCard() {
    if (wasDraggingRef.current) return;
    selectCard(card.id);
  }

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...(overlay ? {} : listeners)}
      role="button"
      tabIndex={overlay ? -1 : 0}
      onClick={overlay ? undefined : openCard}
      onKeyDown={
        overlay
          ? undefined
          : (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                openCard();
              }
            }
      }
      aria-label={`Задача «${card.title}»`}
      className={cn(
        "board-card",
        isDragging && "is-dragging",
        selectedCardId === card.id && "is-selected",
        overlay && "is-overlay",
      )}
    >
      <div className="board-card__body">
        <div className="board-card__top">
          <span className="board-card__title">{card.title}</span>
          {card.foreign ? (
            <span className="board-chip" title="Задачу ведёт другой отдел">
              {card.foreign.departmentTitle} · {card.foreign.statusTitle}
            </span>
          ) : null}
          <span
            className="board-card__prio"
            style={{ color: priorityMeta.color, background: priorityMeta.bg }}
            title={`Приоритет ${priorityMeta.label}`}
          >
            {priorityMeta.short} {priorityWord}
          </span>
        </div>
        {cardProjects.length > 0 ? (
          <div className="board-card__projects">
            {cardProjects.map((project) => (
              <span
                key={project.id}
                className="board-chip"
                style={{ backgroundColor: `${project.color}22`, color: project.color }}
              >
                {project.title}
              </span>
            ))}
          </div>
        ) : null}
        {card.tags.length > 0 || Object.keys(card.customFieldValues).some((id) => card.customFieldValues[id]) ? (
          <div className="board-card__metadata" aria-label="Теги и значения полей">
            {card.tags.map((tag) => (
              <span
                key={tag.id}
                className="board-chip board-metadata-chip"
                style={{ "--tag-color": tag.color } as CSSProperties}
              >
                {tag.name}
              </span>
            ))}
            {board.customFields
              .filter((field) => card.customFieldValues[field.id] !== undefined && card.customFieldValues[field.id] !== "")
              .slice(0, 2)
              .map((field) => (
                <span key={field.id} className="board-chip board-metadata-value">
                  <span>{field.name}:</span> {card.customFieldValues[field.id]}
                </span>
              ))}
          </div>
        ) : null}
        <div className="board-card__meta">
          <div className="board-card__meta-left">
            {dueLabel ? (
              <span className={cn("board-due", due && `is-${due}`)}>{dueLabel}</span>
            ) : null}
            {card.estimateMin ? (
              <span className="board-muted" title="Оценка">
                {formatEstimate(card.estimateMin)}
              </span>
            ) : null}
            {total > 0 ? (
              <span className="board-muted">
                {doneCount}/{total}
              </span>
            ) : null}
            {card.attachments.length > 0 ? (
              <span className="board-muted" title="Вложения">
                {card.attachments.length} влож.
              </span>
            ) : null}
          </div>
          {card.assignees.length > 0 ? (
            <div className="board-avatars">
              {card.assignees.map((a) => (
                <span
                  key={a.id}
                  className="board-avatar"
                  style={{ background: a.avatarColor }}
                  title={a.name}
                >
                  {initials(a.name)}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
