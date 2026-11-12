"use client";

import { useEffect, useState } from "react";
import { DEPARTMENT_STORAGE_KEY, tasksFetch } from "@/lib/tasks/api";

export type DepartmentInfo = { key: string; title: string };
export type TasksAccess = {
  canSwitch: boolean;
  canSeeDigest: boolean;
  current: string;
  departments: DepartmentInfo[];
  /** Отделы, куда можно подать задачу. */
  submitTo: DepartmentInfo[];
};

/** Какие доски отделов и вкладки доступны текущему рабочему месту (решает Tasks). */
export function useTasksAccess(): TasksAccess | null {
  const [access, setAccess] = useState<TasksAccess | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      tasksFetch("boards/departments")
        .then((r) => (r.ok ? (r.json() as Promise<TasksAccess>) : null))
        .then((data) => {
          if (cancelled || !data) return;
          // Не руководителю чужой отдел из прошлого сеанса не нужен.
          if (!data.canSwitch) window.sessionStorage.removeItem(DEPARTMENT_STORAGE_KEY);
          setAccess(data);
        })
        .catch(() => {});
    load();
    window.addEventListener("office:workspace-changed", load);
    return () => {
      cancelled = true;
      window.removeEventListener("office:workspace-changed", load);
    };
  }, []);
  return access;
}

export function selectDepartment(key: string) {
  window.sessionStorage.setItem(DEPARTMENT_STORAGE_KEY, key);
  window.location.reload();
}
