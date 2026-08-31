"use client";

import { useEffect, useRef } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { CardData } from "@/lib/kanban/types";
import { PRIORITIES } from "@/lib/kanban/types";
import {
  cn,
  formatDueDate,
  dueState,
  getCardProjectIds,
  initials,
  priorityStripeOpacity,
} from "@/lib/kanban/utils";
import { useBoard } from "./BoardProvider";

export function Card({ card, overlay = false }: { card: CardData; overlay?: boolean }) {
  const { board, selectCard, selectedCardId } = useBoard();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: card.id,
    data: { type: "card", card },
    disabled: overlay,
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
    .filter(Boolean);
  const wasDraggingRef = useRef(false);
  const due = dueState(card.dueDate);
  const dueLabel = formatDueDate(card.dueDate);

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
      <div
        className="board-card__stripe"
        style={{
          backgroundColor: priorityMeta.dot,
          opacity: priorityStripeOpacity(card.priority),
        }}
      />
      <div className="board-card__body">
        <div className="board-card__top">
          <span className="board-card__title">{card.title}</span>
          <span
            className="board-card__prio"
            style={{ color: priorityMeta.color, background: priorityMeta.bg }}
          >
            {priorityMeta.short}
          </span>
        </div>
        {card.description ? (
          <p className="board-card__desc">{card.description}</p>
        ) : null}
        {cardProjects.length > 0 ? (
          <div className="board-card__projects">
            {cardProjects.map((project) => (
              <span
                key={project!.id}
                className="board-chip"
                style={{ backgroundColor: `${project!.color}22`, color: project!.color }}
              >
                {project!.title}
              </span>
            ))}
          </div>
        ) : null}
        <div className="board-card__meta">
          <div className="board-card__meta-left">
            {dueLabel ? (
              <span className={cn("board-due", due && `is-${due}`)}>{dueLabel}</span>
            ) : null}
            {total > 0 ? (
              <span className="board-muted">
                {doneCount}/{total}
              </span>
            ) : null}
            {card.attachments.length > 0 ? (
              <span className="board-muted">📎 {card.attachments.length}</span>
            ) : null}
          </div>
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
        </div>
      </div>
    </div>
  );
}
