"use client";

import { dailyAnalytics, departmentAnalytics, type AnalyticsMetric, type AnalyticsRow } from "@/lib/tasks/analytics-summary";
import styles from "./OperationalAnalytics.module.css";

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
  const maximum = Math.max(1, ...daily.flatMap(d => [d.received, d.closed]));
  const hasMovement = daily.some(d => d.received || d.closed);
  const departmentTitle = summary.find(d => d.key === drill.department)?.title;
  const dateLabel = (date: string) => date.split("-").reverse().join(".");

  return <>
    <h2 className={styles.heading}>По отделам</h2>
    <div className={styles.scroll}><table className={styles.table}>
      <caption className={styles.srOnly}>Заявки по отделам с учётом выбранного исполнителя</caption>
      <thead><tr><th scope="col">Отдел</th>{columns.map(c => <th scope="col" key={c.key}>{c.label}</th>)}</tr></thead>
      <tbody>{summary.map(d => <tr key={d.key} className={d.key === drill.department ? styles.selectedRow : undefined}>
        <th scope="row"><button onClick={() => onDrill("open", d.key, null)}>{d.title}</button></th>
        {columns.map(c => <td key={c.key} className={styles.numeric}>
          <button aria-label={d.title + ": " + c.label.toLowerCase() + " " + d[c.key]} onClick={() => onDrill(c.key, d.key, null)}>{d[c.key]}</button>
        </td>)}
      </tr>)}</tbody>
    </table></div>
    <h2 className={styles.heading}>По дням{departmentTitle ? <span> / {departmentTitle}</span> : null}</h2>
    <p className={styles.note}>Поступившие и закрытые заявки за выбранный период. Каждый столбец открывает список заявок.</p>
    {hasMovement ? <>
      <div className={styles.legend}><span><i className={styles.receivedColor} aria-hidden="true" />Поступило</span><span><i className={styles.closedColor} aria-hidden="true" />Закрыто</span></div>
      <div className={styles.scroll} role="region" aria-label="График заявок по дням" tabIndex={0}>
        <div className={styles.chart} style={{ gridTemplateColumns: "repeat(" + daily.length + ", minmax(52px, 1fr))" }}>
          {daily.map(day => <div className={styles.chartDay} key={day.date}>
            <div className={styles.bars}>{(["received", "closed"] as const).map(key => {
              const label = key === "received" ? "поступило" : "закрыто";
              const selected = drill.date === day.date && metric === key;
              return <button key={key} className={styles.barButton} aria-pressed={selected}
                aria-label={dateLabel(day.date) + ": " + label + " " + day[key]}
                title={dateLabel(day.date) + ": " + label + " " + day[key]}
                onClick={() => onDrill(key, drill.department, day.date)}>
                <span className={styles.barValue} aria-hidden="true">{day[key]}</span>
                <span className={key === "received" ? styles.receivedColor : styles.closedColor} style={{ height: (day[key] / maximum * 112) + "px" }} aria-hidden="true" />
              </button>;
            })}</div>
            <span className={styles.dayLabel}>{day.date.slice(8, 10) + "." + day.date.slice(5, 7)}</span>
          </div>)}
        </div>
      </div>
    </> : <p className={styles.note}>За период не было поступивших или закрытых заявок.</p>}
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
  </>;
}
