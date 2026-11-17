"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { ClientList } from "@/lib/clients";
import type { CardData } from "@/lib/tasks/types";

type Option = { value: string; label: string };
type State = { key: string; options: Option[] | null; names: Record<string, string>; loading: boolean };

/** Names remain task-scoped for engineers: a grant on one task cannot label another. */
export function useTableClients(cards: CardData[], userId: string | null) {
  const key = JSON.stringify(cards.filter(c => c.clientId).map(c => ({
    task: c.id, client: c.clientId!, assigned: c.assignees.some(a => a.id === userId),
  })));
  const [state, setState] = useState<State>({ key: "", options: null, names: {}, loading: true });
  useEffect(() => {
    let cancelled = false;
    const links = JSON.parse(key) as { task: string; client: string; assigned: boolean }[];
    async function load() {
      let options: Option[] | null = null;
      const names: Record<string, string> = {};
      try {
        const loaded: Option[] = [];
        let offset = 0;
        while (!cancelled) {
          const list = await api<ClientList>(`/api/v1/clients?limit=200&offset=${offset}&sort=name`, { skipAuthRedirect: true });
          loaded.push(...list.items.map(c => ({ value: c.id, label: c.name })));
          offset += list.items.length;
          if (!list.items.length || offset >= list.total) break;
        }
        options = loaded;
        const byId = new Map(loaded.map(o => [o.value, o.label]));
        for (const link of links) if (byId.has(link.client)) names[link.task] = byId.get(link.client)!;
      } catch {
        // No CRM directory permission. Ask only for tasks assigned to this user;
        // Office enforces the assignment and returns its restricted view.
        for (const link of links.filter(l => l.assigned)) {
          if (cancelled) return;
          try {
            const view = await api<{ name: string }>(`/api/v1/clients/${encodeURIComponent(link.client)}/engineer-view?task_id=${encodeURIComponent(link.task)}`, { skipAuthRedirect: true });
            names[link.task] = view.name;
          } catch { /* An unavailable client stays unnamed, even with a legacy field. */ }
        }
      }
      if (!cancelled) setState({ key, options, names, loading: false });
    }
    void load();
    return () => { cancelled = true; };
  }, [key]);
  return state.key === key ? state : { options: null, names: {} as Record<string, string>, loading: true };
}
