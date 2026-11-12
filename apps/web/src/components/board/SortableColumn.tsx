"use client";

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { isSentColumnId, type ColumnData } from "@/lib/tasks/types";
import { Column } from "./Column";
import { cn } from "@/lib/tasks/utils";

export function SortableColumn({ column }: { column: ColumnData }) {
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({
    id: column.id,
    disabled: isSentColumnId(column.id),
    data: { type: "column", columnId: column.id },
  });

  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      className={cn("board-col-wrap", isDragging && "is-dragging")}
    >
      <Column column={column} columnHandleProps={listeners as Record<string, unknown>} />
    </div>
  );
}
