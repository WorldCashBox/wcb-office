export type Deal = {
  id: string;
  title: string;
  client: string;
  amount: number;
  stage: string;
  owner_id: string;
  owner_name: string;
};

export type DealsView = "board" | "list" | "analytics";

export const DEAL_STAGES = [
  { id: "new", label: "Новые" },
  { id: "talk", label: "В работе" },
  { id: "proposal", label: "КП" },
  { id: "won", label: "Успех" },
  { id: "lost", label: "Отказ" },
] as const;

export type DealStageId = (typeof DEAL_STAGES)[number]["id"];

export const STAGE_LABEL: Record<string, string> = Object.fromEntries(
  DEAL_STAGES.map((s) => [s.id, s.label]),
);

export type DealPatch = {
  title?: string;
  client?: string;
  amount?: number;
  stage?: string;
};

export function money(n: number) {
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
    maximumFractionDigits: 0,
  }).format(n);
}

export function parseDealsView(raw: string | null): DealsView {
  if (raw === "list" || raw === "analytics") return raw;
  return "board";
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[1]![0]!).toUpperCase();
}
