import { test } from "node:test";
import assert from "node:assert/strict";
import { analyticsCounts, dailyAnalytics, departmentAnalytics, matchesAnalyticsDay, type AnalyticsRow } from "../src/lib/tasks/analytics-summary";

process.env.TZ = "Asia/Yekaterinburg";
const task = (id: string, patch: Partial<AnalyticsRow> = {}): AnalyticsRow => ({
  id, title: id, status: "Новое", department: "engineering", dueDate: null,
  createdAt: Date.parse("2026-11-16T20:00:00Z") / 1000, completedAt: null,
  assignees: [], received: true, closed: false, open: true, overdue: false, unassigned: true,
  ...patch,
});
const rows = [
  task("first"),
  task("second", { department: "managers", closed: true, open: false, unassigned: false,
    completedAt: Date.parse("2026-11-17T20:00:00Z") / 1000,
    assignees: [{id: "a", name: "A"}, {id: "b", name: "B"}] }),
];
test("daily totals and drilldowns agree in the local timezone, including zero days", () => {
  const daily = dailyAnalytics(rows, "2026-11-16", "2026-11-19");
  assert.deepEqual(daily, [
    {date:"2026-11-16", received:0, closed:0},
    {date:"2026-11-17", received:2, closed:0},
    {date:"2026-11-18", received:0, closed:1},
    {date:"2026-11-19", received:0, closed:0},
  ]);
  for (const day of daily) for (const metric of ["received", "closed"] as const) {
    assert.equal(rows.filter(row => matchesAnalyticsDay(row, metric, day.date)).length, day[metric]);
  }
  const counts = analyticsCounts(rows);
  assert.equal(daily.reduce((n, d) => n + d.received, 0), counts.received);
  assert.equal(daily.reduce((n, d) => n + d.closed, 0), counts.closed);
});
test("department totals include empty departments and never duplicate multiple assignees", () => {
  const summary = departmentAnalytics(rows, [{key:"all",title:"Все"}, {key:"engineering",title:"Инженеры"}, {key:"marketing",title:"Маркетинг"}]);
  assert.equal(summary.find(d => d.key === "marketing")?.received, 0);
  assert.equal(summary.find(d => d.key === "managers")?.closed, 1);
  assert.equal(summary.reduce((n, d) => n + d.received, 0), 2);
  assert.equal(summary.some(d => d.key === "all"), false);
});
test("assignee-filtered series and summaries use the same subset", () => {
  const filtered = rows.filter(row => row.assignees.some(a => a.id === "a"));
  assert.equal(analyticsCounts(filtered).received, 1);
  assert.equal(dailyAnalytics(filtered, "2026-11-17", "2026-11-18")[1].closed, 1);
  assert.equal(departmentAnalytics(filtered, [])[0].received, 1);
});
test("calendar buckets survive daylight-saving transitions without skips or duplicates", () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = "America/New_York";
    assert.deepEqual(dailyAnalytics([], "2026-10-31", "2026-11-03").map(d => d.date), ["2026-10-31","2026-11-01","2026-11-02","2026-11-03"]);
  } finally { process.env.TZ = previous; }
});
