"use client";

import { Suspense } from "react";
import BoardPageInner from "./BoardPageInner";

export default function BoardPage() {
  return (
    <Suspense fallback={<p className="empty-hint">Загружаем доску…</p>}>
      <BoardPageInner />
    </Suspense>
  );
}
