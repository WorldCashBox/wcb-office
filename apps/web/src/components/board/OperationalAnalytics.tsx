"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { tasksFetch } from "@/lib/tasks/api";
import { toIsoDate } from "@/lib/tasks/utils";
import { analyticsCounts, matchesAnalyticsDay, type AnalyticsMetric, type AnalyticsRow } from "@/lib/tasks/analytics-summary";
import { useBoard } from "./BoardProvider";
import { useTasksAccess } from "./useTasksAccess";
import styles from "./OperationalAnalytics.module.css";
import { ProcessSettings } from "./ProcessSettings";
import { AnalyticsBreakdown } from "./AnalyticsBreakdown";

const metrics = [
  { key: "received", label: "Поступило", note: "За период" },
  { key: "closed", label: "Закрыто", note: "За период" },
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
  const resultsRef = useRef<HTMLDivElement>(null);
  const [drill, setDrill] = useState<{ department: string | null; date: string | null }>({ department: null, date: null });
  const [showList,setShowList]=useState(false);
  const triggerRef=useRef<HTMLElement|null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const department = access?.current;

  useEffect(() => { setAssignee(""); }, [department]);
  useEffect(() => { setDrill({ department: null, date: null }); }, [department, from, to, assignee]);

  function showDrill(metric: AnalyticsMetric, department: string | null, date: string | null) {
    setMetric(metric);
    setDrill({ department, date });
    triggerRef.current=document.activeElement as HTMLElement;
    setShowList(true);
  }


  function closeList(){setShowList(false);requestAnimationFrame(()=>triggerRef.current?.focus());}
  useEffect(()=>{
    if(!showList||selectedCardId)return;
    resultsRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const key=(e:KeyboardEvent)=>{
      if(e.key==="Escape"){e.preventDefault();setShowList(false);requestAnimationFrame(()=>triggerRef.current?.focus());}
      if(e.key==="Tab"){
        const nodes=resultsRef.current?.querySelectorAll<HTMLElement>('button,a,input,select,[tabindex="0"]');
        if(!nodes?.length)return;
        const first=nodes[0],last=nodes[nodes.length-1];
        if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
        if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
      }
    };window.addEventListener("keydown",key);return()=>window.removeEventListener("keydown",key);
  },[showList,selectedCardId]);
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
    <ProcessSettings />
    <div className={styles.filters}>
      <label>Начало периода<input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} /></label>
      <label>Конец периода<input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} /></label>
      <label>Исполнитель<select value={assignee} onChange={e => setAssignee(e.target.value)}>
        <option value="">Все исполнители</option>
        {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>
      <button aria-pressed={from === daysAgo(6) && to === daysAgo(0)} onClick={() => { setFrom(daysAgo(6)); setTo(daysAgo(0)); }}>7 дней</button>
      <button aria-pressed={from === daysAgo(29) && to === daysAgo(0)} onClick={() => { setFrom(daysAgo(29)); setTo(daysAgo(0)); }}>30 дней</button>
      <button onClick={() => setRevision(n => n + 1)}>Обновить</button>
    </div>
    {error ? <p role="alert">{error}</p> : !report ? <p role="status">Загружаем аналитику…</p> : <>

      {[{title:"За выбранный период",keys:["received","closed"]},{title:"Текущая очередь",keys:["open","overdue","unassigned"]}].map(group=><section key={group.title} className={styles.metricGroup}>
        <h2>{group.title}</h2><div className={styles.metrics}>
          {metrics.filter(m=>group.keys.includes(m.key)).map(m=><article key={m.key} className={styles.metric}>
            <span>{m.label}</span><strong>{counts[m.key]}</strong>
            <button onClick={()=>showDrill(m.key,null,null)} aria-label={"Посмотреть заявки: "+m.label.toLowerCase()}>Посмотреть заявки</button>
          </article>)}
        </div>
      </section>)}
      <AnalyticsBreakdown rows={rows} departments={summaryDepartments} from={from} to={to} onDrill={showDrill} />

      {showList?<div className={styles.listBackdrop} onClick={e=>{if(e.target===e.currentTarget&&!selectedCardId)closeList();}} aria-hidden={selectedCardId?true:undefined}>
        <div className={styles.listDialog} role="dialog" aria-modal="true" aria-labelledby="analytics-list-title" ref={resultsRef}>
          <button className={styles.backButton} onClick={closeList}>Вернуться к аналитике</button>
      {(drill.department || drill.date) ? <div className={styles.drillScope} role="status">
        <span>{drill.department ? departmentName(drill.department) : "Все выбранные отделы"}{drill.date ? " / " + drill.date.split("-").reverse().join(".") : ""}</span>

      </div> : null}
      <h2 id="analytics-list-title" className={styles.heading}>{metrics.find(m => m.key === metric)?.label} <span>{selected.length}</span></h2>
      {!selected.length ? <p>Заявок по выбранным условиям нет.</p> : <div className={styles.scroll}><table className={styles.table}>
        <caption className={styles.srOnly}>Заявки по выбранному показателю</caption>
        <thead><tr><th scope="col">Заявка</th><th scope="col">Отдел</th><th scope="col">Статус</th><th scope="col">Исполнитель</th><th scope="col">Срок</th></tr></thead>
        <tbody>{selected.map(r => <tr key={r.id}><td><button onClick={() => openTask(r.id)}>{r.title}</button></td><td>{departmentName(r.department)}</td><td>{r.status}</td><td>{r.assignees.map(a => a.name).join(", ") || "Не назначен"}</td><td>{r.dueDate ? r.dueDate.split("-").reverse().join(".") : "Не задан"}</td></tr>)}</tbody>
      </table></div>}

        </div>
      </div>:null}
    </>}
  </section>;
}
