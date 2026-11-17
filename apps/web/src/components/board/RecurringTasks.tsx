"use client";

import { DataTable } from "@wcb/ui/react";
import Link from "next/link";
import { useCallback, useEffect, useState, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { Select } from "@/components/Select";
import { INTERVALS, maintenanceTaskStatus, type MaintenancePlan } from "@/lib/maintenance";
import { useBoard } from "./BoardProvider";
import styles from "./RecurringTasks.module.css";

export function recurringDate(iso:string) {
  const [y,m,d]=iso.split("-"); return `${d}.${m}.${y}`;
}

export function RecurringTasks() {
  const {openCreate}=useBoard();
  const search=useSearchParams();
  const [data,setData]=useState<{items:MaintenancePlan[];total:number}|null>(null);
  const [state,setState]=useState(search.get("schedule") || search.get("state")==="all" ? "all":"active");
  const [query,setQuery]=useState("");
  const [extraPlan,setExtraPlan]=useState<MaintenancePlan|null>(null);
  const [offset,setOffset]=useState(0);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [selected,setSelected]=useState<string|null>(search.get("schedule"));
  const [history,setHistory]=useState<{scheduled_date:string;completed_date:string;snapshot:{task_id?:string;department?:string;title:string}}[]|null>(null);
  const [historyError,setHistoryError]=useState("");
  const generation=useRef(0);
  const panel=useRef<HTMLElement>(null);
  const opener=useRef<HTMLButtonElement|null>(null);
  const load=useCallback(async()=>{
    const current=++generation.current;
    setBusy(true);setError("");
    try {
      const client=search.get("client");
      const data=await api<{items:MaintenancePlan[];total:number}>(`/api/v1/task-schedules?state=${state}&q=${encodeURIComponent(query)}&limit=50&offset=${offset}${client ? `&client_id=${encodeURIComponent(client)}`:""}`);
      if(current===generation.current)setData(data);
    } catch(e){if(current===generation.current)setError(e instanceof Error?e.message:"Не удалось загрузить повторения");}
    finally{if(current===generation.current)setBusy(false);}
  },[state,offset,search,query]);
  useEffect(()=>{void load();return()=>{++generation.current;};},[load]);
  useEffect(()=>{window.addEventListener("tasks:schedules-changed",load);return()=>window.removeEventListener("tasks:schedules-changed",load);},[load]);
  const p=data?.items.find(p=>p.id===selected) || (extraPlan?.id===selected?extraPlan:null);
  useEffect(()=>{if(p)panel.current?.focus();},[p?.id]);
  useEffect(()=>{
    let alive=true;setHistory(null);setHistoryError("");setExtraPlan(null);
    if(selected) api<MaintenancePlan>(`/api/v1/task-schedules/${selected}`).then(p=>{if(alive)setExtraPlan(p);}).catch(()=>{});
    if(selected) api<{items:NonNullable<typeof history>}>(`/api/v1/task-schedules/${selected}/history`)
      .then(h=>{if(alive)setHistory(h.items);}).catch(e=>{if(alive)setHistoryError(e instanceof Error?e.message:"Не удалось загрузить историю");});
    return()=>{alive=false;};
  },[selected]);
  async function change(p:MaintenancePlan,status:string) {
    setBusy(true);setError("");
    try {await api(`/api/v1/task-schedules/${p.id}/state`,{method:"PATCH",body:JSON.stringify({version:p.version,status})});await load();}
    catch(e){setError(e instanceof Error?e.message:"Не удалось изменить повторение");}
    finally{setBusy(false);}
  }
  const inFlight=(p:MaintenancePlan)=>!!p.issue && p.issue.status!=="done" && (p.issue.status!=="pending" || p.issue.attempts>0);
  return <section className={styles.root} aria-label="Повторяющиеся задачи">
    <div className={styles.toolbar}>
      <Select aria-label="Состояние повторений" value={state} onChange={value=>{setState(value);setOffset(0);setSelected(null);}} options={[{value:"active",label:"Активные"},{value:"paused",label:"На паузе"},{value:"archived",label:"Архив"},{value:"all",label:"Все"}]} />
      <input type="search" className="input" aria-label="Поиск повторяющихся задач" placeholder="Найти задачу" value={query} onChange={e=>{setQuery(e.target.value);setOffset(0);}} />
      {search.get("client") ? <Link href="/tasks?view=recurring">Все клиенты</Link> : null}
      <button type="button" className="btn btn-primary" onClick={()=>openCreate({kind:"task",repeat:true,clientId:search.get("client")})}>Создать повторение</button>
      <button type="button" className="btn-ghost" disabled={busy} onClick={()=>void load()}>Обновить</button>
    </div>
    {error ? <p className="error" role="alert">{error}</p> : null}
    {busy ? <p className="board-muted" role="status">Загрузка…</p> : null}
    {data?.total===0 && !busy ? <p className={styles.empty}>Повторяющихся задач пока нет. Создайте задачу и включите повторение.</p> : null}
    {!!data?.items.length ? <DataTable label="Повторяющиеся задачи" header={<tr><th scope="col">Задача</th><th scope="col">Ответственный</th><th scope="col">Ближайший срок</th><th scope="col">Повторение</th><th scope="col">Состояние</th><th scope="col">Заявка</th></tr>}>{data.items.map(row=><tr key={row.id} className={selected===row.id ? styles.selected:undefined}>
        <td className="tv-cell"><button type="button" className="tv-open tv-title" aria-expanded={selected===row.id} aria-controls={selected===row.id?"recurrence-detail":undefined} onClick={e=>{opener.current=e.currentTarget;setSelected(selected===row.id?null:row.id);}}>{row.title}</button>{row.client_name ? <span className={styles.secondary}>{row.client_name}{row.equipment_name ? ` / ${row.equipment_name}`:""}</span>:null}</td>
        <td>{row.responsible_name || "Не назначен"}</td><td><time className={styles.date} dateTime={row.next_date}>{recurringDate(row.next_date)}</time></td>
        <td>{INTERVALS.find(i=>Number(i.value)===row.interval_months)?.label}</td><td>{row.automation_error ? "Ошибка" : row.status==="paused" ? "На паузе" : row.status==="archived" ? "В архиве" : !row.auto_tasks ? "Не включено" : "Активно"}</td>
        <td>{row.issue?.task_url && row.issue.task_state!=="missing" ? <Link href={row.issue.task_url}>Открыть заявку</Link>:"Пока нет"}</td>
      </tr>)}</DataTable> : null}
    {p ? <section ref={panel} id="recurrence-detail" tabIndex={-1} className={styles.details} aria-label={`Повторение: ${p.title}`}>
      <header><h2>{p.title}</h2><button type="button" className="btn-ghost" onClick={()=>{setSelected(null);requestAnimationFrame(()=>opener.current?.focus());}}>Закрыть</button></header>
      <p>{maintenanceTaskStatus(p)}</p>
      {p.automation_error ? <p className="error" role="alert">{p.automation_error}</p>:null}
      {p.note ? <p className={styles.note}>{p.note}</p>:null}
      {p.can_edit && p.status!=="completed" && p.status!=="archived" ? <div className={styles.actions}>
        {!inFlight(p) ? <button type="button" className="btn-ghost" onClick={()=>openCreate({kind:"task",schedule:p})}>{p.auto_tasks ? "Изменить повторение":"Настроить повторение"}</button>:null}
        {p.auto_tasks ? <button type="button" className="btn-ghost" disabled={busy} onClick={()=>void change(p,p.status==="paused"?"active":"paused")}>{p.status==="paused"?"Возобновить":"На паузу"}</button>:null}
        {!inFlight(p) || p.issue?.task_state==="missing" ? <button type="button" className="btn-ghost" disabled={busy} onClick={()=>void change(p,"archived")}>В архив</button>:null}
      </div>:null}
      <h3>Выполнения</h3>
      {historyError ? <p role="alert" className="error">{historyError}</p>:null}
      {history?.length===0 ? <p className="board-muted">Выполнений пока нет.</p>:null}
      {history ? <ul className={styles.history}>{history.map((h,i)=><li key={i}><time className={styles.date}>{recurringDate(h.completed_date)}</time>{h.snapshot.task_id ? <Link href={`/tasks?card=${h.snapshot.task_id}&department=${h.snapshot.department}`}>Выполненная заявка</Link>:<span>{h.snapshot.title}</span>}</li>)}</ul>:null}
    </section>:null}
    {data && data.total>50 ? <div className={styles.toolbar}><button className="btn-ghost" disabled={!offset || busy} onClick={()=>setOffset(n=>n-50)}>Назад</button><span>{offset+1}–{Math.min(offset+50,data.total)} из {data.total}</span><button className="btn-ghost" disabled={offset+50>=data.total || busy} onClick={()=>setOffset(n=>n+50)}>Далее</button></div>:null}
  </section>;
}
