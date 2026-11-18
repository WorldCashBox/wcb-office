"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Shell } from "@/components/Shell";
import { api, User } from "@/lib/api";
import { hasModule } from "@/lib/org-gates";
import { DEPARTMENT_STORAGE_KEY, tasksFetch } from "@/lib/tasks/api";
import type { BoardData, Assignee } from "@/lib/tasks/types";
import { normalizeCardKind, normalizeMeetingStatus, normalizePriority, sessionFromOfficeUser } from "@/lib/tasks/utils";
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
    tags: raw.tags ?? [],
    customFields: raw.customFields ?? [],
    columns: raw.columns.map((col) => ({
      ...col,
      cards: col.cards.map((card) => {
        const kind = normalizeCardKind(card.kind);
        return {
          ...card,
          priority: normalizePriority(card.priority),
          kind,
          startTime: card.startTime ?? null,
          endTime: card.endTime ?? null,
          startsAt: card.startsAt ?? null,
          endsAt: card.endsAt ?? null,
          meetingStatus: normalizeMeetingStatus(kind, card.meetingStatus),
          projectIds: card.projectIds?.length
            ? card.projectIds
            : card.projectId
              ? [card.projectId]
              : [],
          tags: card.tags ?? [],
          customFieldValues: card.customFieldValues ?? {},
          assignees: card.assignees ?? [],
          subtasks: card.subtasks ?? [],
          attachments: card.attachments ?? [],
        };
      }),
    })),
  };
}

export default function TasksPageInner() {
  const search = useSearchParams();
  const deepCardId = search.get("card");
  const deepProjectId = search.get("project");
  const deepDepartment = search.get("department");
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
        // A task link may arrive from a maintenance notification in another department.
        // Only leadership can select this scope; the signed proxy enforces that rule.
        if (deepCardId && deepDepartment && ["engineering", "managers", "development", "marketing"].includes(deepDepartment)) {
          window.sessionStorage.setItem(DEPARTMENT_STORAGE_KEY, deepDepartment);
        }
        const me = await api<User>("/api/v1/auth/me");
        setUser(me);
        if (!hasModule(me, "board")) {
          return;
        }

        const directory = await api<DirectoryUser[]>("/api/v1/users/directory");
        let syncedUsers: Assignee[] | undefined;
        try {
          const syncRes = await tasksFetch("users/sync", {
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
            console.warn(`Tasks users/sync failed (${syncRes.status})`);
          }
        } catch (syncErr) {
          console.warn("Tasks users/sync error", syncErr);
        }

        const boardRes = await tasksFetch("boards/current");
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

  const allowed = hasModule(user, "board");

  return (
    <Shell
      title="Задачи"
      topbarExtra={allowed ? <TasksViewTabs /> : undefined}
      userName={user?.name}
      userModules={user?.modules}
      userRole={user?.role}
    >
      {loading ? (
        <p className="empty-hint">Загружаем задачи…</p>
      ) : user && !allowed ? (
        <div className="people-denied" role="status">
          <p className="people-denied__title">Нет доступа</p>
          <p className="people-denied__text">Модуль задач не подключён для этой организации.</p>
        </div>
      ) : error ? (
        <p className="error">{error}</p>
      ) : !board || !sessionUser ? (
        <p className="error">Задачи не найдены</p>
      ) : (
        <BoardProvider key={board.id} initialBoard={board} sessionUser={sessionUser} organizationId={user?.org_id ?? ""}>
          <BoardApp deepProjectId={deepProjectId} />
        </BoardProvider>
      )}
    </Shell>
  );
}
