"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { tasksFetch } from "@/lib/tasks/api";
import { toIsoDate } from "@/lib/tasks/utils";
import { analyticsCounts, matchesAnalyticsDay, type AnalyticsMetric, type AnalyticsRow } from "@/lib/tasks/analytics-summary";
import { useBoard } from "./BoardProvider";
import { useTasksAccess } from "./useTasksAccess";
import styles from "./OperationalAnalytics.module.css";
import { AnalyticsBreakdown } from "./AnalyticsBreakdown";

const metrics = [
  { key: "received", label: "Поступило", note: "За период" },
  { key: "closed", label: "Закрыто", note: "За период, остаются закрытыми" },
  { key: "open", label: "Открыто", note: "Сейчас" },
  { key: "overdue", label: "Просрочено", note: "Сейчас" },
  { key: "unassigned", label: "Без исполнителя", note: "Среди открытых" },
] as const;
type Report = { rows: AnalyticsRow[] };
function daysAgo(days: number) { const date = new Date(); date.setDate(date.getDate() - days); return toIsoDate(date); }

export function OperationalAnalytics() {
  const { board, selectCard, selectedCardId } = useBoard();
  const access = useTasksAccess();
  const [from, setFrom] = useState(() => daysAgo(6));
  const [to, setTo] = useState(() => daysAgo(0));
  const [assignee, setAssignee] = useState("");
  const [metric, setMetric] = useState<AnalyticsMetric>("open");
  const resultsRef = useRef<HTMLHeadingElement>(null);
  const [drill, setDrill] = useState<{ department: string | null; date: string | null }>({ department: null, date: null });
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const department = access?.current;

  useEffect(() => { setAssignee(""); }, [department]);
  useEffect(() => { setDrill({ department: null, date: null }); }, [department, from, to, assignee]);

  function showDrill(metric: AnalyticsMetric, department: string | null, date: string | null) {
    setMetric(metric);
    setDrill({ department, date });
    requestAnimationFrame(() => resultsRef.current?.scrollIntoView({ block: "start" }));
  }

  function openTask(id: string) {
    if (board.columns.some(column => column.cards.some(card => card.id === id))) selectCard(id);
    else {
      // Another employee may have created the task since this page loaded.
      const url = new URL(window.location.href);
      url.searchParams.set("card", id);
      window.location.assign(url.toString());
    }
  }

  useEffect(() => {
    if (!department) return;
    const abort = new AbortController();
    setReport(null); setError("");
    const start = new Date(from + "T00:00:00");
    const end = new Date(to + "T00:00:00");
    end.setDate(end.getDate() + 1);
    if (!from || !to || from > to || !Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end.getTime() - start.getTime() > 366 * 86400000) {
      setError("Выберите период до одного года: начало не позже окончания.");
      return;
    }
    const params = new URLSearchParams({ department, since: String(start.getTime() / 1000), until: String(end.getTime() / 1000), today: toIsoDate(new Date()) });
    tasksFetch(`analytics?${params}`, { signal: abort.signal }).then(async response => {
      if (!response.ok) throw new Error(response.status === 403 ? "Аналитика доступна руководителю." : "Не удалось загрузить аналитику. Попробуйте обновить данные.");
      return response.json() as Promise<Report>;
    }).then(data => { if (!abort.signal.aborted) setReport(data); })
      .catch(err => { if (!abort.signal.aborted) setError(err.message); });
    return () => abort.abort();
  }, [from, to, department, revision, selectedCardId]);

  const people = useMemo(() => [...new Map((report?.rows || []).flatMap(r => r.assignees).map(a => [a.id, a])).values()].sort((a, b) => a.name.localeCompare(b.name, "ru")), [report]);
  const rows = (report?.rows || []).filter(r => !assignee || r.assignees.some(a => a.id === assignee));
  const counts = analyticsCounts(rows);
  const selected = rows.filter(r => (!drill.department || r.department === drill.department) && matchesAnalyticsDay(r, metric, drill.date))
    .sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999") || a.title.localeCompare(b.title, "ru"));
  const departmentName = (key: string) => access?.departments.find(d => d.key === key)?.title || key;
  const summaryDepartments = (access?.departments || []).filter(d => department === "all" || d.key === department);

  return <section className={styles.page} aria-label="Оперативная аналитика">
    <div className={styles.filters}>
      <label>С<input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} /></label>
      <label>По<input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} /></label>
      <label>Исполнитель<select value={assignee} onChange={e => setAssignee(e.target.value)}>
        <option value="">Все исполнители</option>
        {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>
      <button className="btn" onClick={() => { setFrom(daysAgo(6)); setTo(daysAgo(0)); }}>7 дней</button>
      <button className="btn" onClick={() => { setFrom(daysAgo(29)); setTo(daysAgo(0)); }}>30 дней</button>
      <button className="btn" onClick={() => setRevision(n => n + 1)}>Обновить</button>
    </div>
    {error ? <p role="alert">{error}</p> : !report ? <p role="status">Загружаем аналитику…</p> : <>
      <div className={styles.metrics} aria-label="Показатели заявок">
        {metrics.map(m => <button key={m.key} className={styles.metric} aria-pressed={metric === m.key && !drill.department && !drill.date} onClick={() => showDrill(m.key, null, null)}>
          <span>{m.label}</span><strong>{counts[m.key]}</strong><small>{m.note}</small>
        </button>)}
      </div>
      <p className={styles.note}>Период относится к поступившим и закрытым заявкам. Открытые и просроченные учитываются за всё время. Встречи исключены.</p>
      <details className={styles.note}><summary>Как считаем закрытые заявки</summary>Учитываем последний переход в «Готово» за период, если заявка остаётся закрытой. Повторно открытые заявки исключены. Удалённые заявки и закрытия без записи в истории не входят в расчёт. Исполнители и отделы соответствуют текущим назначениям.</details>
      <AnalyticsBreakdown rows={rows} departments={summaryDepartments} from={from} to={to} drill={drill} metric={metric} onDrill={showDrill} />
      {(drill.department || drill.date) ? <div className={styles.drillScope} role="status">
        <span>{drill.department ? departmentName(drill.department) : "Все выбранные отделы"}{drill.date ? " / " + drill.date.split("-").reverse().join(".") : ""}</span>
        <button onClick={() => setDrill({ department: null, date: null })}>Снять уточнение</button>
      </div> : null}
      <h2 className={styles.heading} ref={resultsRef} style={{ scrollMarginTop: 160 }}>{metrics.find(m => m.key === metric)?.label} <span>{selected.length}</span></h2>
      {!selected.length ? <p>Заявок по выбранным условиям нет.</p> : <div className={styles.scroll}><table className={styles.table}>
        <caption className={styles.srOnly}>Заявки по выбранному показателю</caption>
        <thead><tr><th scope="col">Заявка</th><th scope="col">Отдел</th><th scope="col">Статус</th><th scope="col">Исполнитель</th><th scope="col">Срок</th></tr></thead>
        <tbody>{selected.map(r => <tr key={r.id}><td><button onClick={() => openTask(r.id)}>{r.title}</button></td><td>{departmentName(r.department)}</td><td>{r.status}</td><td>{r.assignees.map(a => a.name).join(", ") || "Не назначен"}</td><td>{r.dueDate ? r.dueDate.split("-").reverse().join(".") : "Не задан"}</td></tr>)}</tbody>
      </table></div>}
    </>}
  </section>;
}
