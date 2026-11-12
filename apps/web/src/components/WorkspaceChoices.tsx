"use client";
import type { WorkspaceRole } from "@/lib/workspaces";
import styles from "./workspace-choices.module.css";

export function WorkspaceChoices({ roles, selected, disabled, onChange }: {
  roles: WorkspaceRole[]; selected: string[]; disabled: boolean; onChange: (keys: string[]) => void;
}) {
  return <fieldset className="people-modules"><legend>Рабочие места</legend>
    <div className={styles.options}>{roles.map(role => <button key={role.key} type="button" className={styles.option}
      aria-pressed={selected.includes(role.key)} disabled={disabled}
      onClick={() => onChange(selected.includes(role.key) ? selected.filter(k => k !== role.key) : [...selected, role.key])}>
      {role.title}<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ visibility: selected.includes(role.key) ? "visible" : "hidden" }}><path d="m3 8 3 3 7-7" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>)}</div>
  </fieldset>;
}
