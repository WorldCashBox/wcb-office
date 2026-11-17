"use client";

import { Select } from "@/components/Select";
import { selectDepartment, type TasksAccess } from "./useTasksAccess";

/** Переключатель отделов — только у руководства. У остальных доска их отдела без выбора. */
export function DepartmentSwitcher({ access, className }: { access: TasksAccess | null; className?: string }) {
  if (!access?.canSwitch) return null;
  return (
    <Select
      className={className}
      aria-label="Отдел"
      value={access.current}
      options={access.departments.map((d) => ({ value: d.key, label: d.title }))}
      onChange={(value) => {
        if (value !== access.current) selectDepartment(value);
      }}
    />
  );
}
