"use client";

import { useEffect } from "react";
import { useBoard } from "./BoardProvider";
import { Board } from "./Board";
import { BoardToolbar } from "./BoardToolbar";
import { CardModal } from "./CardModal";

export function BoardApp({ deepCardId }: { deepCardId?: string | null }) {
  const { selectCard, toast, clearToast } = useBoard();

  useEffect(() => {
    if (deepCardId) selectCard(deepCardId);
  }, [deepCardId, selectCard]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(clearToast, 3200);
    return () => window.clearTimeout(t);
  }, [toast, clearToast]);

  return (
    <div className="board">
      <BoardToolbar />
      <div className="board-canvas">
        <Board />
      </div>
      <CardModal />
      {toast ? (
        <div className={`board-toast is-${toast.tone}`} role="status">
          {toast.message}
        </div>
      ) : null}
    </div>
  );
}
