"use client";

import { Select } from "@/components/Select";
import { selectDepartment, type TasksAccess } from "./useTasksAccess";

/** Переключатель отделов — только у руководства. У остальных доска их отдела без выбора. */
export function DepartmentSwitcher({ access }: { access: TasksAccess | null }) {
  if (!access?.canSwitch) return null;
  return (
    <Select
      aria-label="Отдел"
      value={access.current}
      options={access.departments.map((d) => ({ value: d.key, label: d.title }))}
      onChange={(value) => {
        if (value !== access.current) selectDepartment(value);
      }}
    />
  );
}
