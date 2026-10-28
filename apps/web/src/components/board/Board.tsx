"use client";

import { useEffect, useState, useRef } from "react";
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  closestCorners,
  pointerWithin,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
} from "@dnd-kit/sortable";
import { useBoard } from "./BoardProvider";
import { SortableColumn } from "./SortableColumn";
import { Card } from "./Card";
import { AddColumn } from "./AddColumn";
import type { CardData, BoardData } from "@/lib/tasks/types";
import { sortCardsByPriority } from "@/lib/tasks/utils";

const COLUMN_DROP_PREFIX = "column-";

/**
 * Default dnd-kit auto-scroll (acceleration 10, 20% edge zone) flings the board
 * to the last column as soon as the pointer nears the right edge. Narrower edge
 * zone and a gentler speed keep a drop onto a nearby column controllable.
 */
const AUTO_SCROLL = {
  acceleration: 5,
  interval: 10,
  threshold: { x: 0.12, y: 0.15 },
};

/**
 * Sortable column wrappers (id = column.id) are droppables too; when a card
 * lands on one, onDragEnd finds no target and the drop silently does nothing.
 * Cards may only target other cards or a column body (`column-<id>`); columns
 * only target other columns.
 */
const collisionDetection: CollisionDetection = (args) => {
  const isBody = (id: unknown) => String(id).startsWith(COLUMN_DROP_PREFIX);
  if (args.active.data.current?.type === "column") {
    return closestCorners({
      ...args,
      droppableContainers: args.droppableContainers.filter((c) => !isBody(c.id)),
    });
  }
  const scoped = {
    ...args,
    droppableContainers: args.droppableContainers.filter(
      (c) => c.data.current?.type === "card" || isBody(c.id),
    ),
  };
  const hits = pointerWithin(scoped);
  const pool = hits.length ? hits : closestCorners(scoped);
  const card = pool.find((h) => !isBody(h.id));
  return card ? [card] : pool.slice(0, 1);
};

export function Board() {
  const { board, boardColumns, moveCard, moveColumn } = useBoard();
  const [activeCardId, setActiveCardId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduceMotion(mq.matches);
    const onChange = () => setReduceMotion(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  /* Колёсико: вертикальный жест → горизонтальный скролл колонок,
     но не перехватываем, пока внутри стадии ещё есть куда скроллить */
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      const dx = e.deltaX;
      const dy = e.deltaY;
      if (Math.abs(dx) > Math.abs(dy)) return;
      if (dy === 0) return;

      const target = e.target;
      if (target instanceof Element) {
        const cardsEl = target.closest(".board-column__cards");
        if (cardsEl instanceof HTMLElement) {
          const canDown = cardsEl.scrollTop + cardsEl.clientHeight < cardsEl.scrollHeight - 1;
          const canUp = cardsEl.scrollTop > 1;
          if ((dy > 0 && canDown) || (dy < 0 && canUp)) return;
        }
      }

      const max = el.scrollWidth - el.clientWidth;
      if (max <= 0) return;
      const next = Math.min(max, Math.max(0, el.scrollLeft + dy));
      if (next === el.scrollLeft) return;
      e.preventDefault();
      el.scrollLeft = next;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const columnsOrdered = boardColumns;

  function onDragStart(e: DragStartEvent) {
    setDragging(true);
    const data = e.active.data.current;
    if (data?.type === "card") setActiveCardId(e.active.id as string);
  }

  function onDragEnd(e: DragEndEvent) {
    setDragging(false);
    setActiveCardId(null);
    const { active, over } = e;
    if (!over) return;
    const activeData = active.data.current;
    if (!activeData) return;

    if (activeData.type === "column") {
      if (active.id !== over.id) moveColumn(String(active.id), String(over.id));
      return;
    }

    if (activeData.type === "card") {
      const cardId = String(active.id);
      let toColumnId: string;
      let toIndex: number;
      const overId = String(over.id);
      if (overId.startsWith("column-")) {
        toColumnId = overId.replace(/^column-/, "");
        const col = board.columns.find((c) => c.id === toColumnId);
        toIndex = col ? columnCardsSorted(board, toColumnId).length : 0;
      } else {
        const overCard = findCard(board, overId);
        if (!overCard) return;
        toColumnId = overCard.columnId;
        const sorted = columnCardsSorted(board, toColumnId);
        toIndex = sorted.findIndex((c) => c.id === overCard.id);
        if (toIndex === -1) return;
      }
      const activeCard = findCard(board, cardId);
      if (!activeCard) return;
      if (activeCard.columnId === toColumnId) {
        const sorted = columnCardsSorted(board, toColumnId);
        const fromIndex = sorted.findIndex((c) => c.id === cardId);
        if (fromIndex === -1 || fromIndex === toIndex) return;
        if (fromIndex < toIndex) toIndex -= 1;
      }
      void moveCard(cardId, toColumnId, toIndex);
    }
  }

  const activeCard = activeCardId ? findCard(board, activeCardId) : null;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      autoScroll={AUTO_SCROLL}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        setDragging(false);
        setActiveCardId(null);
      }}
    >
      <div ref={scrollRef} className={dragging ? "board-scroll is-dragging" : "board-scroll"}>
        <SortableContext
          items={columnsOrdered.map((c) => c.id)}
          strategy={horizontalListSortingStrategy}
        >
          {columnsOrdered.map((col) => (
            <SortableColumn key={col.id} column={col} />
          ))}
        </SortableContext>
        <AddColumn />
      </div>
      <DragOverlay
        dropAnimation={
          reduceMotion ? null : { duration: 180, easing: "cubic-bezier(0.18,0.67,0.6,1.22)" }
        }
      >
        {activeCard ? (
          <div className="board-card-overlay">
            <Card card={activeCard} overlay />
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

function columnCardsSorted(board: BoardData, columnId: string): CardData[] {
  const col = board.columns.find((c) => c.id === columnId);
  return col ? sortCardsByPriority(col.cards) : [];
}

function findCard(board: BoardData, id: string) {
  for (const col of board.columns) {
    const c = col.cards.find((card) => card.id === id);
    if (c) return c;
  }
  return null;
}
