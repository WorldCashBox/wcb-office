/** Same-origin proxy → Tasks API (`/api/tasks/*`). */
export async function tasksFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const clean = path.startsWith("/") ? path.slice(1) : path;
  const headers = new Headers(init.headers);
  if (!(init.body instanceof FormData) && init.body != null && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return fetch(`/api/tasks/${clean}`, {
    ...init,
    headers,
    credentials: "include",
  });
}

/** @deprecated use tasksFetch */
export const tasksFetch = tasksFetch;
