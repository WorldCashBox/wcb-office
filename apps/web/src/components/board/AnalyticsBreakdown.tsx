"use client";

import { dailyAnalytics, departmentAnalytics, type AnalyticsMetric, type AnalyticsRow } from "@/lib/tasks/analytics-summary";
import styles from "./OperationalAnalytics.module.css";
import { AnalyticsTrendChart } from "./AnalyticsTrendChart";

const columns: { key: AnalyticsMetric; label: string }[] = [
  { key: "received", label: "Поступило" }, { key: "closed", label: "Закрыто" },
  { key: "open", label: "Открыто" }, { key: "overdue", label: "Просрочено" },
  { key: "unassigned", label: "Без исполнителя" },
];
export function AnalyticsBreakdown({ rows, departments, from, to, drill, metric, onDrill }: {
  rows: AnalyticsRow[]; departments: { key: string; title: string }[]; from: string; to: string;
  drill: { department: string | null; date: string | null }; metric: AnalyticsMetric;
  onDrill: (metric: AnalyticsMetric, department: string | null, date: string | null) => void;
}) {
  const summary = departmentAnalytics(rows, departments);
  const scope = drill.department ? rows.filter(r => r.department === drill.department) : rows;
  const daily = dailyAnalytics(scope, from, to);
  const hasMovement = daily.some(d => d.received || d.closed);
  const departmentTitle = summary.find(d => d.key === drill.department)?.title;
  const dateLabel = (date: string) => date.split("-").reverse().join(".");

  return <>
    <h2 className={styles.heading}>По дням{departmentTitle ? <span> / {departmentTitle}</span> : null}</h2>
    <p className={styles.note}>Выберите день на графике, затем нажмите на показатель, чтобы открыть заявки.</p>
    {hasMovement ? <AnalyticsTrendChart days={daily} onPick={(key, date) => onDrill(key, drill.department, date)} /> : <p className={styles.note}>За период не было поступивших или закрытых заявок.</p>}
    <details className={styles.dailyData}><summary>Данные по дням</summary>
      <div className={styles.scroll}><table className={styles.table}>
        <caption className={styles.srOnly}>Точные значения графика по дням</caption>
        <thead><tr><th scope="col">Дата</th><th scope="col">Поступило</th><th scope="col">Закрыто</th></tr></thead>
        <tbody>{daily.map(d => <tr key={d.date}><th scope="row">{dateLabel(d.date)}</th>
          <td><button aria-label={dateLabel(d.date) + ": поступило " + d.received} onClick={() => onDrill("received", drill.department, d.date)}>{d.received}</button></td>
          <td><button aria-label={dateLabel(d.date) + ": закрыто " + d.closed} onClick={() => onDrill("closed", drill.department, d.date)}>{d.closed}</button></td>
        </tr>)}</tbody>
      </table></div>
    </details>
    <h2 className={styles.heading}>По отделам</h2>
    <div className={styles.scroll}><table className={styles.table}>
      <caption className={styles.srOnly}>Заявки по отделам с учётом выбранного исполнителя</caption>
      <thead><tr><th scope="col">Отдел</th>{columns.map(c => <th scope="col" key={c.key}>{c.label}</th>)}</tr></thead>
      <tbody>{summary.map(d => <tr key={d.key} className={d.key === drill.department ? styles.selectedRow : undefined}>
        <th scope="row"><button onClick={() => onDrill("open", d.key, null)}>{d.title}</button></th>
        {columns.map(c => <td key={c.key} className={styles.numeric}>
          <button data-zero={d[c.key] === 0 || undefined} aria-label={d.title + ": " + c.label.toLowerCase() + " " + d[c.key]} onClick={() => onDrill(c.key, d.key, null)}>{d[c.key]}</button>
        </td>)}
      </tr>)}</tbody>
    </table></div>
  </>;
}
