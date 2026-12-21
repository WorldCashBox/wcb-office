import { refreshSessionOnce } from "@/lib/api";

export const DEPARTMENT_STORAGE_KEY = "tasks.department";

/** Same-origin proxy → Tasks API (`/api/tasks/*`). */
async function tasksFetchOnce(path: string, init: RequestInit = {}): Promise<Response> {
  const clean = path.startsWith("/") ? path.slice(1) : path;
  const headers = new Headers(init.headers);
  if (!(init.body instanceof FormData) && init.body != null && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (typeof window !== "undefined") {
    const department = window.sessionStorage.getItem(DEPARTMENT_STORAGE_KEY);
    if (department) headers.set("x-tasks-department", department);
  }
  return fetch(`/api/tasks/${clean}`, {
    ...init,
    headers,
    credentials: "include",
  });
}

export async function tasksFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const response = await tasksFetchOnce(path, init);
  if (response.status !== 401 || init.signal?.aborted) {
    noteTaskMutation(path, init, response);
    return response;
  }
  // Доска ходит мимо api(), поэтому просроченный access сам не обновляется.
  let refreshed = false;
  try {
    refreshed = await refreshSessionOnce();
  } catch {
    refreshed = false;
  }
  const next = refreshed && !init.signal?.aborted ? await tasksFetchOnce(path, init) : response;
  noteTaskMutation(path, init, next);
  return next;
}

function noteTaskMutation(path: string, init: RequestInit, response: Response): void {
  const clean = path.startsWith("/") ? path.slice(1) : path;
  const cardPath = /^cards\/([^/?]+)(?:\/|\?|$)/.exec(clean);
  const method = (init.method ?? "GET").toUpperCase();
  if (response.ok && typeof window !== "undefined" && method !== "GET" && cardPath && cardPath[1] !== "reorder") {
    window.dispatchEvent(new CustomEvent("task:updated", { detail: decodeURIComponent(cardPath[1]!) }));
  }
}
