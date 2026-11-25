"use client";

import { ISSUE_LABELS, type TaskIssue, type TasksView } from "@/lib/tasks/types";
import { useBoard } from "./BoardProvider";
import styles from "./TaskWorkspace.module.css";

const issues = Object.keys(ISSUE_LABELS) as TaskIssue[];

export function IssueSummary({ view }: { view: TasksView }) {
  const { filters, setFilters, filterStats } = useBoard();

  function toggle(issue: TaskIssue) {
    const next = filters.issue === issue ? null : issue;
    setFilters({ issue: next, ...(next === "overdue" ? { dueFrom: "", dueTo: "" } : {}) });
    if (next && (view === "calendar" || view === "plan")) {
      const url = new URL(window.location.href);
      url.searchParams.set("view", "table");
      window.history.pushState(null, "", url);
    }
  }

  return (
    <div role="group" aria-label="Требуют внимания" className={styles.issueSummary}>
      {issues.map((issue) => (
        <button key={issue} type="button" className="task-quick-filter" aria-pressed={filters.issue === issue}
          data-urgent={issue === "overdue" && filterStats.issues.overdue > 0}
          aria-label={`${filterStats.issues[issue]} ${ISSUE_LABELS[issue]}`}
          onClick={() => toggle(issue)}>
          <span>{ISSUE_LABELS[issue]}</span>
          {issue === "overdue" && filterStats.issues[issue] > 0 ? <strong>{filterStats.issues[issue]}</strong> : null}
        </button>
      ))}
    </div>
  );
}
