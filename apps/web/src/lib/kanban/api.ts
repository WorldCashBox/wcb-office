/** Same-origin proxy → Kanban API (`/api/kanban/*`). */
export async function kanbanFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const clean = path.startsWith("/") ? path.slice(1) : path;
  const headers = new Headers(init.headers);
  if (!(init.body instanceof FormData) && init.body != null && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return fetch(`/api/kanban/${clean}`, {
    ...init,
    headers,
    credentials: "include",
  });
}
