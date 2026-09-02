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
import { TasksViewTabs } from "@/components/board/TasksViewTabs";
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

export default function TasksPageInner() {
  const search = useSearchParams();
  const deepCardId = search.get("card");
  const deepProjectId = search.get("project");
  const [user, setUser] = useState<User | null>(null);
  const [board, setBoard] = useState<BoardData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    rememberRecent({
      id: "board",
      label: "Задачи",
      href: "/tasks",
      external: false,
    });

    (async () => {
      try {
        const me = await api<User>("/api/v1/auth/me");
        setUser(me);

        const directory = await api<DirectoryUser[]>("/api/v1/users/directory");
        let syncedUsers: Assignee[] | undefined;
        try {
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
          if (syncRes.ok) {
            const syncJson = (await syncRes.json()) as { users?: Assignee[] };
            syncedUsers = syncJson.users;
          } else {
            console.warn(`Kanban users/sync failed (${syncRes.status})`);
          }
        } catch (syncErr) {
          console.warn("Kanban users/sync error", syncErr);
        }

        const boardRes = await kanbanFetch(`boards/${BOARD_ID}`);
        if (!boardRes.ok) {
          const text = await boardRes.text();
          const short =
            text.trim().startsWith("<") || text.length > 200
              ? `Задачи недоступны (${boardRes.status})`
              : text || `Задачи недоступны (${boardRes.status})`;
          throw new Error(short);
        }
        const data = normalizeBoard((await boardRes.json()) as BoardData);
        if (syncedUsers?.length) {
          data.users = syncedUsers.map((u) => ({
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
    <Shell
      title="Задачи"
      topbarExtra={<TasksViewTabs />}
      userName={user?.name}
      userModules={user?.modules}
      userRole={user?.role}
    >
      {loading ? (
        <p className="empty-hint">Загружаем задачи…</p>
      ) : error ? (
        <p className="error">{error}</p>
      ) : !allowed ? (
        <p className="error">Нет доступа к модулю задач</p>
      ) : !board || !sessionUser ? (
        <p className="error">Задачи не найдены</p>
      ) : (
        <BoardProvider initialBoard={board} sessionUser={sessionUser}>
          <BoardApp deepCardId={deepCardId} deepProjectId={deepProjectId} />
        </BoardProvider>
      )}
    </Shell>
  );
}
