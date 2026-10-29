const KEY = "wcb_office_recent";
const MAX = 6;

export type RecentItem = {
  id: string;
  label: string;
  href: string;
  external: boolean;
  at: number;
};

export function rememberRecent(item: Omit<RecentItem, "at">) {
  if (typeof window === "undefined") return;
  const next: RecentItem = { ...item, at: Date.now() };
  const prev = readRecent().filter((r) => r.id !== item.id);
  const list = [next, ...prev].slice(0, MAX);
  localStorage.setItem(KEY, JSON.stringify(list));
}

export function readRecent(): RecentItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RecentItem[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r) => r && typeof r.href === "string" && typeof r.label === "string")
      .map((r) => r.id === "sbis-msa"
        ? { ...r, label: "Аналитика СБИС", href: "/sbis-msa", external: false }
        : r);
  } catch {
    return [];
  }
}
