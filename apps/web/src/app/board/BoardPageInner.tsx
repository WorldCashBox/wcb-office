"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Shell } from "@/components/Shell";
import { api, User } from "@/lib/api";
import { kanbanFetch } from "@/lib/kanban/api";
import { BOARD_ID, type BoardData, type Assignee } from "@/lib/kanban/types";
import { normalizePriority, sessionFromOfficeUser } from "@/lib/kanban/utils";
import { BoardProvider } from "@/components/board/BoardProvider";
import { BoardApp } from "@/components/board/BoardApp";
import { rememberRecent } from "@/lib/recent";

type DirectoryUser = {
  id: string;
  email: string;
  name: string;
  first_name?: string;
};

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

    (async () => {
      try {
        const me = await api<User>("/api/v1/auth/me");
        setUser(me);

        const directory = await api<DirectoryUser[]>("/api/v1/users/directory");
        const syncRes = await kanbanFetch("users/sync", {
          method: "POST",
          body: JSON.stringify({
            users: directory.map((u) => ({
              id: u.id,
              name: u.name,
              email: u.email,
            })),
          }),
        });
        if (!syncRes.ok) {
          const text = await syncRes.text();
          throw new Error(text || `Синхронизация сотрудников (${syncRes.status})`);
        }
        const syncJson = (await syncRes.json()) as { users?: Assignee[] };

        const boardRes = await kanbanFetch(`boards/${BOARD_ID}`);
        if (!boardRes.ok) {
          const text = await boardRes.text();
          throw new Error(text || `Доска недоступна (${boardRes.status})`);
        }
        const data = normalizeBoard((await boardRes.json()) as BoardData);
        if (syncJson.users?.length) {
          data.users = syncJson.users.map((u) => ({
            id: u.id,
            name: u.name,
            email: u.email ?? null,
            avatarColor: u.avatarColor,
          }));
        }
        setBoard(data);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Ошибка загрузки");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const sessionUser = useMemo(() => {
    if (!user) return null;
    return sessionFromOfficeUser(user);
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
      ) : !board || !sessionUser ? (
        <p className="error">Доска не найдена</p>
      ) : (
        <BoardProvider initialBoard={board} sessionUser={sessionUser}>
          <BoardApp deepCardId={deepCardId} />
        </BoardProvider>
      )}
    </Shell>
  );
}
