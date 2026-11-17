"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { MaintenancePlan, MaintenanceHistory } from "@/lib/maintenance";

/** CRM shows linked work; creating and completing belong to Tasks. */
export function MaintenancePlans({clientId}: {clientId?:string;clientName?:string;canCreate:boolean;onChanged?:()=>void}) {
  const [items,setItems]=useState<MaintenancePlan[]|null>(null);
  const [error,setError]=useState("");
  const [history,setHistory]=useState<MaintenanceHistory[]|null>(null);
  useEffect(()=>{
    let alive=true;
    api<{items:MaintenancePlan[]}>(`/api/v1/client-maintenance?state=all&limit=100${clientId?`&client_id=${clientId}`:""}`)
      .then(data=>{if(alive)setItems(data.items);}).catch(e=>{if(alive)setError(e instanceof Error?e.message:"Не удалось загрузить задачи");});
    return()=>{alive=false;};
  },[clientId]);
  async function loadHistory(id:string) {
    setError("");
    try {setHistory((await api<{items:MaintenanceHistory[]}>(`/api/v1/client-maintenance/${id}/history`)).items);}
    catch(e){setError(e instanceof Error?e.message:"Не удалось загрузить историю");}
  }
  const date=(value:string)=>value.split("-").reverse().join(".");
  return <section className="clients-tab" aria-label="Связанные повторяющиеся задачи">
    <Link href={`/tasks?view=recurring${clientId?`&client=${clientId}`:""}`}>Открыть повторяющиеся задачи</Link>
    {error?<p className="error" role="alert">{error}</p>:null}
    {!items&&!error?<p role="status">Загрузка…</p>:null}
    {items?.length===0?<p className="muted">У клиента пока нет задач по расписанию.</p>:null}
    <ul className="recurring-client-list">{items?.map(p=><li key={p.id}>
      <Link href={`/tasks?view=recurring&schedule=${p.id}&client=${p.client_id}&state=all`}>{p.title}</Link>
      <time dateTime={p.next_date}>{date(p.next_date)}</time>
      <span className="muted">{p.responsible_name || "Не назначен"}</span>
      <button type="button" className="btn-ghost" onClick={()=>void loadHistory(p.id)}>История</button>
    </li>)}</ul>
    {history?<section aria-label="История обслуживания"><h3>История обслуживания</h3>{history.length===0?<p className="muted">Выполнений пока нет.</p>:null}<ul>{history.map(h=><li key={h.id}>{date(h.completed_date)}. {h.snapshot.title}{h.snapshot.task_id ? <> <Link href={`/tasks?card=${h.snapshot.task_id}&department=${h.snapshot.department}`}>Открыть заявку</Link></>:null}</li>)}</ul></section>:null}
  </section>;
}
