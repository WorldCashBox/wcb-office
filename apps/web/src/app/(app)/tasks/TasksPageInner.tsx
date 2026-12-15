"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Shell } from "@/components/Shell";
import { api, User } from "@/lib/api";
import { hasModule } from "@/lib/org-gates";
import { DEPARTMENT_STORAGE_KEY, tasksFetch } from "@/lib/tasks/api";
import type { BoardData, Assignee } from "@/lib/tasks/types";
import { normalizeCardKind, normalizeMeetingStatus, normalizePriority, sessionFromOfficeUser } from "@/lib/tasks/utils";
import { BoardProvider } from "@/components/board/BoardProvider";
import styles from "@/components/board/TaskWorkspace.module.css";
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
  const deepJobId = search.get("job");
  const deepProjectId = search.get("project");
  const deepDepartment = search.get("department");
  const [user, setUser] = useState<User | null>(null);
  const [board, setBoard] = useState<BoardData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const [loadVersion, setLoadVersion] = useState(0);
  const reloadBoard = useCallback(() => {
    setLoading(true);
    setBoard(null);
    setError("");
    setLoadVersion((version) => version + 1);
  }, []);

  useEffect(() => {
    rememberRecent({
      id: "board",
      label: "Задачи",
      href: "/tasks",
      external: false,
    });

    // Apply notification links on entry only. A workspace switch clears this override.
    if ((deepCardId || deepJobId) && deepDepartment && ["all", "engineering", "managers", "development", "marketing"].includes(deepDepartment)) {
      window.sessionStorage.setItem(DEPARTMENT_STORAGE_KEY, deepDepartment);
    }
    window.addEventListener("office:workspace-changed", reloadBoard);
    return () => window.removeEventListener("office:workspace-changed", reloadBoard);
  }, [reloadBoard]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    (async () => {
      try {
        const me = await api<User>("/api/v1/auth/me", { signal });
        if (signal.aborted) return;
        setUser(me);
        if (!hasModule(me, "board")) {
          return;
        }

        const directory = await api<DirectoryUser[]>("/api/v1/users/directory", { signal });
        let syncedUsers: Assignee[] | undefined;
        try {
          const syncRes = await tasksFetch("users/sync", {
            method: "POST",
            signal,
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
          if (signal.aborted) return;
          console.warn("Tasks users/sync error", syncErr);
        }

        const boardRes = await tasksFetch("boards/current", { signal, cache: "no-store" });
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
        if (!signal.aborted) setBoard(data);
      } catch (e) {
        if (!signal.aborted) setError(e instanceof Error ? e.message : "Ошибка загрузки");
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [loadVersion]);

  const sessionUser = useMemo(() => {
    if (!user) return null;
    return sessionFromOfficeUser(user);
  }, [user]);

  const [navigationHost, setNavigationHost] = useState<HTMLDivElement | null>(null);
  const allowed = hasModule(user, "board");

  const ready = allowed && !loading && !error && !!board && !!sessionUser;

  return (
    <Shell
      title={ready ? "" : "Задачи"}
      topbarExtra={ready ? <div className={styles.headerHost} data-tasks-header="" ref={setNavigationHost} /> : undefined}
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
        <div role="alert">
          <p className="error">{error}</p>
          <button type="button" className="btn-ghost" onClick={reloadBoard}>Повторить</button>
        </div>
      ) : !board || !sessionUser ? (
        <p className="error">Задачи не найдены</p>
      ) : (
        <BoardProvider key={board.id} initialBoard={board} sessionUser={sessionUser} organizationId={user?.org_id ?? ""}>
          <BoardApp navigationHost={navigationHost} deepProjectId={deepProjectId} />
        </BoardProvider>
      )}
    </Shell>
  );
}
