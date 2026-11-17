import { toIsoDate } from "./utils";

export const ANALYTICS_METRICS = ["received", "closed", "open", "overdue", "unassigned"] as const;
export type AnalyticsMetric = typeof ANALYTICS_METRICS[number];
export type AnalyticsRow = Record<AnalyticsMetric, boolean> & {
  id: string; title: string; status: string; department: string; dueDate: string | null;
  createdAt: number; completedAt: number | null;
  assignees: { id: string; name: string }[];
};
export const analyticsCounts = (rows: AnalyticsRow[]) => Object.fromEntries(
  ANALYTICS_METRICS.map(key => [key, rows.filter(row => row[key]).length]),
) as Record<AnalyticsMetric, number>;

export function dailyAnalytics(rows: AnalyticsRow[], from: string, to: string) {
  const days = new Map<string, { date: string; received: number; closed: number }>();
  const start = new Date(from + "T00:00:00");
  const end = new Date(to + "T00:00:00");
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return [];
  // Calendar days, not 86400-second steps: a DST boundary must not duplicate a day.
  for (const day = start; day <= end && days.size < 366; day.setDate(day.getDate() + 1)) {
    const date = toIsoDate(day);
    days.set(date, { date, received: 0, closed: 0 });
  }
  for (const row of rows) {
    if (row.received) {
      const day = days.get(toIsoDate(new Date(row.createdAt * 1000)));
      if (day) day.received++;
    }
    if (row.closed && row.completedAt != null) {
      const day = days.get(toIsoDate(new Date(row.completedAt * 1000)));
      if (day) day.closed++;
    }
  }
  return [...days.values()];
}

export function departmentAnalytics(rows: AnalyticsRow[], departments: { key: string; title: string }[]) {
  const titles = new Map(departments.filter(d => d.key !== "all").map(d => [d.key, d.title]));
  for (const row of rows) if (!titles.has(row.department)) titles.set(row.department, row.department);
  return [...titles].map(([key, title]) => ({
    key, title, ...analyticsCounts(rows.filter(row => row.department === key)),
  }));
}

export function matchesAnalyticsDay(row: AnalyticsRow, metric: AnalyticsMetric, date: string | null) {
  if (!row[metric]) return false;
  if (!date) return true;
  const timestamp = metric === "received" ? row.createdAt : metric === "closed" ? row.completedAt : null;
  return timestamp != null && toIsoDate(new Date(timestamp * 1000)) === date;
}
