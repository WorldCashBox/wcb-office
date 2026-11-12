/** Pure helpers for /infra: grouping, ordering, human titles. Old reports (no group/hint) still work. */

export type Status = "ok" | "warn" | "crit" | "unknown";
export type Level = "info" | "warn" | "crit" | "ok";

export type Check = {
  key: string;
  name?: string;
  status: Status;
  value?: string | number | null;
  title?: string;
  hint?: string | null;
  group?: string | null;
  ts?: string | null;
};

export const GROUP_ORDER = ["sites", "services", "resources", "security", "certs", "backup", "changes"] as const;

export const GROUP_LABELS: Record<string, string> = {
  sites: "Сайты",
  services: "Сервисы",
  resources: "Ресурсы",
  security: "Безопасность",
  certs: "Сертификаты",
  backup: "Бэкап",
  changes: "Изменения на сервере",
  other: "Прочее",
};

export const STATUS_ORDER: Record<Status, number> = { crit: 0, warn: 1, unknown: 2, ok: 3 };

function byStatusThenName(a: Check, b: Check): number {
  return (
    STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || (a.name || a.key).localeCompare(b.name || b.key, "ru")
  );
}

/** Checks that are not ok, worst first. */
export function attentionChecks(checks: Check[]): Check[] {
  return checks.filter((c) => c.status !== "ok").sort(byStatusThenName);
}

export type Group = { id: string; checks: Check[]; ok: number; problems: number };

/** Known groups in the agreed order, then unknown group ids, then «other» (no group). Empty groups are dropped. */
export function groupChecks(checks: Check[]): Group[] {
  const buckets = new Map<string, Check[]>();
  for (const c of checks) {
    const id = c.group && c.group.trim() ? c.group : "other";
    buckets.set(id, [...(buckets.get(id) ?? []), c]);
  }
  const known: string[] = [...GROUP_ORDER];
  const extra = [...buckets.keys()].filter((id) => !known.includes(id) && id !== "other").sort();
  return [...known, ...extra, "other"]
    .filter((id) => buckets.has(id))
    .map((id) => {
      const list = [...(buckets.get(id) as Check[])].sort(byStatusThenName);
      const ok = list.filter((c) => c.status === "ok").length;
      return { id, checks: list, ok, problems: list.length - ok };
    });
}

/** `baseline.accepted` is a service key: show a human sentence instead. */
export function eventTitle(ev: { key: string; title: string }): string {
  if (ev.key === "baseline.accepted") return "Изменения на сервере подтверждены";
  return ev.title;
}
