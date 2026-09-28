"use client";

import { Suspense } from "react";
import TasksPageInner from "./TasksPageInner";

export default function TasksPage() {
  return (
    <Suspense fallback={<p className="empty-hint">Загружаем задачи…</p>}>
      <TasksPageInner />
    </Suspense>
  );
}
