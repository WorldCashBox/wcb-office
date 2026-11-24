import { api as officeApi } from "@/lib/api";

export type AuthSession = {
  access_token: string;
  org_id: string;
  org_slug: string;
  user_id: string;
  email: string;
  full_name: string;
  role: string;
  department?: string;
};

/** Same-origin Office API. Cookie session, no second token. */
export const API_URL = "";

let memory: AuthSession | null = null;

export function loadSession(): AuthSession | null {
  return memory;
}

export async function refreshSession(): Promise<AuthSession | null> {
  try {
    memory = await officeApi<AuthSession>("/api/v1/desk/session");
    return memory;
  } catch {
    memory = null;
    return null;
  }
}

export async function api<T>(path: string, options: RequestInit = {}, _session?: AuthSession | null): Promise<T> {
  return officeApi<T>(path, options);
}
