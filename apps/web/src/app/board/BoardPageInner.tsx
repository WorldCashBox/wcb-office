"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Shell } from "@/components/Shell";
import { api, User } from "@/lib/api";
import { kanbanFetch } from "@/lib/kanban/api";
import { BOARD_ID, type BoardData } from "@/lib/kanban/types";
import { normalizePriority, sessionFromOfficeEmail } from "@/lib/kanban/utils";
import { BoardProvider } from "@/components/board/BoardProvider";
import { BoardApp } from "@/components/board/BoardApp";
import { rememberRecent } from "@/lib/recent";

function normalizeBoard(raw: BoardData): BoardData {
  return {
    ...raw,
    columns: raw.columns.map((col) => ({
      ...col,
      cards: col.cards.map((card) => ({
        ...card,
        priority: normalizePriority(card.priority),
        projectIds: card.projectIds?.length
          ? card.projectIds
          : card.projectId
            ? [card.projectId]
            : [],
        assignees: card.assignees ?? [],
        subtasks: card.subtasks ?? [],
        attachments: card.attachments ?? [],
      })),
    })),
  };
}

export default function BoardPageInner() {
  const search = useSearchParams();
  const deepCardId = search.get("card");
  const [user, setUser] = useState<User | null>(null);
  const [board, setBoard] = useState<BoardData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    rememberRecent({
      id: "board",
      label: "Доска",
      href: "/board",
      external: false,
    });
    Promise.all([api<User>("/api/v1/auth/me"), kanbanFetch(`boards/${BOARD_ID}`)])
      .then(async ([u, boardRes]) => {
        setUser(u);
        if (!boardRes.ok) {
          const text = await boardRes.text();
          throw new Error(text || `Доска недоступна (${boardRes.status})`);
        }
        const data = (await boardRes.json()) as BoardData;
        setBoard(normalizeBoard(data));
      })
      .catch((e: Error) => setError(e.message || "Ошибка загрузки"))
      .finally(() => setLoading(false));
  }, []);

  const sessionUser = useMemo(() => {
    if (!user) return null;
    return sessionFromOfficeEmail(user.email, user.name, user.role);
  }, [user]);

  const allowed = !!user?.modules?.includes("board");

  return (
    <Shell userName={user?.name} userModules={user?.modules} userRole={user?.role}>
      {loading ? (
        <p className="empty-hint">Загружаем доску…</p>
      ) : error ? (
        <p className="error">{error}</p>
      ) : !allowed ? (
        <p className="error">Нет доступа к модулю доски</p>
      ) : !board ? (
        <p className="error">Доска не найдена</p>
      ) : (
        <BoardProvider initialBoard={board} sessionUser={sessionUser}>
          <BoardApp deepCardId={deepCardId} />
        </BoardProvider>
      )}
    </Shell>
  );
}
