"use client";
import { dailyAnalytics, departmentAnalytics, type AnalyticsMetric, type AnalyticsRow } from "@/lib/tasks/analytics-summary";
import { AnalyticsTrendChart } from "./AnalyticsTrendChart";
import styles from "./OperationalAnalytics.module.css";
export function AnalyticsBreakdown({rows,departments,from,to,onDrill}:{
 rows:AnalyticsRow[];departments:{key:string;title:string}[];from:string;to:string;
 onDrill:(metric:AnalyticsMetric,department:string|null,date:string|null)=>void;
}) {
 const days=dailyAnalytics(rows,from,to),summary=departmentAnalytics(rows,departments);
 return <>
  <section className={styles.panel}><div className={styles.panelHeader}><h2>Поступление и закрытие заявок</h2><span>{from.split("-").reverse().join(".")} – {to.split("-").reverse().join(".")}</span></div>
   {days.some(d=>d.received||d.closed)?<AnalyticsTrendChart days={days}/>:<p className={styles.note}>За выбранный период поступлений и закрытий нет.</p>}
  </section>
  <section className={styles.panel}><div className={styles.panelHeader}><h2>Нагрузка по отделам</h2><span>Текущая очередь</span></div>
  <div className={styles.scroll}><table className={styles.table+" "+styles.departmentTable}>
   <caption className={styles.srOnly}>Нагрузка по отделам</caption>
   <thead><tr><th scope="col">Отдел</th><th scope="col">Открыто</th><th scope="col">Просрочено</th><th scope="col">Без исполнителя</th><th scope="col">Подробности</th></tr></thead>
   <tbody>{summary.map(d=><tr key={d.key}><th scope="row">{d.title}</th>{(["open","overdue","unassigned"] as const).map(k=><td className={styles.numeric} key={k}>{d[k]}</td>)}<td><button onClick={()=>onDrill("open",d.key,null)} aria-label={"Посмотреть заявки: "+d.title}>Посмотреть заявки</button></td></tr>)}</tbody>
  </table></div></section>
 </>;
}
