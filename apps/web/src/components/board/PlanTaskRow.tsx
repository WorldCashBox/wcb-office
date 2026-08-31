"use client";

import type { Assignee, CardData, ProjectData } from "@/lib/kanban/types";
import { PRIORITIES } from "@/lib/kanban/types";
import { cn, dueState, formatDueDate, getCardProjectIds, initials } from "@/lib/kanban/utils";

type Props = {
  row: CardData & { columnTitle: string };
  projectById: Map<string, ProjectData>;
  selected: boolean;
  compact?: boolean;
  showColumnTitle?: boolean;
  /** Показать первого ответственного (для плоского списка «На фоне»). */
  showAssignee?: boolean;
  onSelect: (id: string) => void;
};

export function PlanTaskRow({
  row,
  projectById,
  selected,
  compact = false,
  showColumnTitle = false,
  showAssignee = false,
  onSelect,
}: Props) {
  const projects = getCardProjectIds(row)
    .map((id) => projectById.get(id))
    .filter(Boolean);
  const due = dueState(row.dueDate);
  const dueLabel = formatDueDate(row.dueDate);
  const prio = PRIORITIES[row.priority];
  const assignee: Assignee | undefined = row.assignees[0];

  return (
    <button
      type="button"
      className={cn(
        "board-plan__row",
        compact && "board-plan__row--compact",
        selected && "is-selected",
      )}
      onClick={() => onSelect(row.id)}
    >
      <span className="board-plan__row-title">{row.title}</span>
      <span className="board-plan__row-meta">
        {showAssignee ? (
          assignee ? (
            <span className="board-plan__row-assignee" title={assignee.name}>
              <span
                className="board-avatar board-avatar--sm"
                style={{ background: assignee.avatarColor }}
                aria-hidden
              >
                {initials(assignee.name)}
              </span>
              <span>{assignee.name}</span>
            </span>
          ) : (
            <span className="board-muted">Без ответственного</span>
          )
        ) : null}
        {projects.map((p) => (
          <span
            key={p!.id}
            className="board-chip"
            style={{
              backgroundColor: `${p!.color}22`,
              color: p!.color,
            }}
          >
            {p!.title}
          </span>
        ))}
        {showColumnTitle ? <span className="board-muted">{row.columnTitle}</span> : null}
        {dueLabel ? (
          <span className={cn("board-due", due && `is-${due}`)}>{dueLabel}</span>
        ) : null}
        {row.priority >= 4 ? (
          <span
            className="board-card__prio"
            style={{ color: prio.color, background: prio.bg }}
            title={prio.label}
          >
            {prio.short}
          </span>
        ) : null}
      </span>
    </button>
  );
}
