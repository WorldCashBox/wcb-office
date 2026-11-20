"use client";

import type { Assignee, CardData, CustomFieldData, ProjectData } from "@/lib/tasks/types";
import type { CSSProperties } from "react";
import { PRIORITIES } from "@/lib/tasks/types";
import { cn, columnKind, dueState, formatDueDate, getCardProjectIds, initials } from "@/lib/tasks/utils";

type Props = {
  row: CardData & { columnTitle: string };
  projectById: Map<string, ProjectData>;
  customFieldById: Map<string, CustomFieldData>;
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
  customFieldById,
  selected,
  compact = false,
  showColumnTitle = false,
  showAssignee = false,
  onSelect,
}: Props) {
  const projects = getCardProjectIds(row)
    .map((id) => projectById.get(id))
    .filter(Boolean);
  const due = columnKind(row.foreign?.statusTitle ?? row.columnTitle) === "done" ? null : dueState(row.dueDate);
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
      {row.foreign ? (
        <span className="board-chip" title="Задачу ведёт другой отдел">
          {row.foreign.departmentTitle} · {row.foreign.statusTitle}
        </span>
      ) : null}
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
        {row.tags.map((tag) => (
          <span
            key={tag.id}
            className="board-chip board-metadata-chip"
            style={{ "--tag-color": tag.color } as CSSProperties}
          >
            {tag.name}
          </span>
        ))}
        {Object.entries(row.customFieldValues)
          .filter(([, value]) => value !== "")
          .slice(0, 2)
          .map(([fieldId, value]) => {
            const field = customFieldById.get(fieldId);
            if (!field) return null;
            return (
              <span key={fieldId} className="board-chip board-metadata-value">
                <span>{field.name}:</span> {value}
              </span>
            );
          })}
        {showColumnTitle ? <span className="board-muted">{row.columnTitle}</span> : null}
        {dueLabel ? (
          <span className={cn("board-due", due && `is-${due}`)}>{due === "overdue" ? "Просрочено " : ""}{dueLabel}</span>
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
