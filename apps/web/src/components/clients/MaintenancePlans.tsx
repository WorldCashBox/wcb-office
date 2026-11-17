"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Select } from "@/components/Select";
import { api } from "@/lib/api";
import type { ClientList, DirectoryUser, Equipment } from "@/lib/clients";
import { INTERVALS, MAINTENANCE_DEPARTMENTS, MAINTENANCE_STATES, maintenanceDate, maintenanceToday, maintenancePreparationDate, maintenanceTaskStatus, type MaintenancePlan, type MaintenanceHistory } from "@/lib/maintenance";

const BASE = "/api/v1/client-maintenance";
const message = (e: unknown) => e instanceof Error ? e.message : "Не удалось сохранить. Повторите попытку.";
type Props = { clientId?: string; clientName?: string; canCreate: boolean; onChanged?: () => void };

export function MaintenancePlans({ clientId, clientName, canCreate, onChanged }: Props) {
  const [data, setData] = useState<{items: MaintenancePlan[]; total: number} | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [state, setState] = useState("active");
  const [near, setNear] = useState(false);
  const [offset, setOffset] = useState(0);
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const generation = useRef(0);
  const opener = useRef<HTMLButtonElement | null>(null);
  const addTrigger = useRef<HTMLButtonElement>(null);
  function closePanel() {
    const wasCreating = creating;
    setCreating(false); setSelected(null);
    requestAnimationFrame(() => (wasCreating ? addTrigger.current : opener.current)?.focus());
  }
  const load = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true);
    const params = new URLSearchParams({state, limit: "25", offset: String(offset)});
    if (clientId) params.set("client_id", clientId);
    if (near) {
      const until = new Date(`${maintenanceToday()}T12:00:00`);
      until.setDate(until.getDate() + 30);
      params.set("due_before", `${until.getFullYear()}-${String(until.getMonth()+1).padStart(2,"0")}-${String(until.getDate()).padStart(2,"0")}`);
    }
    try {
      const result = await api<{items: MaintenancePlan[]; total: number}>(`${BASE}?${params}`);
      if (current === generation.current) { setData(result); setError(""); }
    } catch (e) { if (current === generation.current) { setError(message(e)); setData(null); } }
    finally { if (current === generation.current) setLoading(false); }
  }, [state, clientId, near, offset]);
  useEffect(() => { void load(); return () => { ++generation.current; }; }, [load]);

  async function saved(text: string) {
    setNotice(text); setCreating(false); setSelected(null);
    await load(); onChanged?.();
  }
  const plan = data?.items.find(p => p.id === selected);
  return <section className="clients-tab maintenance" aria-label="Плановые работы">
    <div className="clients-toolbar">
      <Select aria-label="Состояние расписания" value={state} options={[
        {value:"active",label:"Предстоящие"}, {value:"paused",label:"На паузе"},
        {value:"completed",label:"Выполненные"}, {value:"archived",label:"Архив"}, {value:"all",label:"Все работы"},
      ]} onChange={v => {setState(v);setOffset(0);setSelected(null);}} />
      <label className="clients-check"><input type="checkbox" checked={near} onChange={e => {setNear(e.target.checked);setOffset(0);setSelected(null);}} />Ближайшие 30 дней и просроченные</label>
      {canCreate && !creating ? <button type="button" ref={addTrigger} className="btn btn-primary clients-toolbar__new" onClick={e => {opener.current=e.currentTarget;setCreating(true);setSelected(null);setNotice("");}}>Добавить работу</button> : null}
    </div>
    <p role="status" className="muted maintenance-notice">{notice}</p>
    {creating ? <PlanForm clientId={clientId} clientName={clientName} onCancel={closePanel} onSaved={() => saved("Работа добавлена в расписание.")} /> : null}
    {error ? <div role="alert"><p className="error">{error}</p><button className="btn btn-ghost" type="button" onClick={() => void load()}>Повторить загрузку</button></div> : null}
    {loading ? <p className="muted" role="status">Загрузка расписания…</p> : null}
    {!loading && data?.total === 0 ? <div className="clients-empty"><p>{state === "active" && !near ? "Плановых работ пока нет. Добавьте ТО или другую работу на определённую дату." : "Работ с такими условиями нет."}</p></div> : null}
    {!loading ? <ul className="maintenance-list">{data?.items.map(p => <li key={p.id} className="maintenance-row">
      <div className="maintenance-row__date"><time dateTime={p.next_date}>{maintenanceDate(p.next_date)}</time><span className={p.state === "overdue" ? "error" : "muted"}>{MAINTENANCE_STATES[p.state]}</span></div>
      <div className="maintenance-row__work"><button className="maintenance-title" type="button" aria-expanded={selected === p.id} onClick={e => {opener.current=e.currentTarget;setSelected(selected === p.id ? null : p.id);setCreating(false);setNotice("");}}>{p.title}</button>
        {!clientId ? <Link href={`/clients/${p.client_id}`}>{p.client_name}</Link> : null}
        {p.equipment_name ? <span className="muted">{p.equipment_name}</span> : null}
      </div>
      <div className="maintenance-row__owner"><span>{p.responsible_name || "Ответственный не назначен"}</span><span className="muted">{INTERVALS.find(i => Number(i.value) === p.interval_months)?.label}</span></div>
    </li>)}</ul> : null}
    {data && data.total > 25 ? <div className="clients-pager"><button className="btn btn-ghost" disabled={offset===0 || loading} onClick={() => {setOffset(Math.max(0,offset-25));setSelected(null);}}>Назад</button><span>{offset+1}–{Math.min(offset+25,data.total)} из {data.total}</span><button className="btn btn-ghost" disabled={offset+25>=data.total || loading} onClick={() => {setOffset(offset+25);setSelected(null);}}>Далее</button></div> : null}
    {plan && !creating && !loading ? <PlanDetails key={`${plan.id}-${plan.version}`} plan={plan} onClose={closePanel} onSaved={saved} /> : null}
  </section>;
}

function PlanForm({ plan, clientId, clientName, onCancel, onSaved }: {
  plan?: MaintenancePlan; clientId?: string; clientName?: string; onCancel: () => void; onSaved: () => Promise<void>;
}) {
  const [client, setClient] = useState(plan?.client_id || clientId || "");
  const [query, setQuery] = useState("");
  const [clients, setClients] = useState<ClientList | null>(null);
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [users, setUsers] = useState<DirectoryUser[]>([]);
  const [title, setTitle] = useState(plan?.title || "");
  const [nextDate, setNextDate] = useState(plan?.next_date || maintenanceToday());
  const [interval, setInterval] = useState(String(plan?.interval_months ?? 0));
  const [prepare, setPrepare] = useState(String(plan?.prepare_days ?? 3));
  const [responsible, setResponsible] = useState(plan?.responsible_id || "none");
  const [equipmentId, setEquipmentId] = useState(plan?.equipment_id || "none");
  const [checklist, setChecklist] = useState(plan?.checklist.join("\n") || "");
  const [note, setNote] = useState(plan?.note || "");
  const [status, setStatus] = useState(plan?.status || "active");
  const [autoTasks, setAutoTasks] = useState(plan?.auto_tasks || false);
  const [department, setDepartment] = useState(plan?.department || "engineering");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [linksReady, setLinksReady] = useState(false);
  const [linksRetry, setLinksRetry] = useState(0);
  const [eligibleUsers, setEligibleUsers] = useState<DirectoryUser[]>([]);
  const [eligibleReady, setEligibleReady] = useState(false);
  const [eligibleError, setEligibleError] = useState("");
  const titleRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const issued = !!plan?.issue && plan.issue.status !== "done" && (plan.issue.status !== "pending" || plan.issue.attempts > 0);
  useEffect(() => {formRef.current?.querySelector<HTMLElement>("input:not(:disabled), button:not(:disabled), textarea:not(:disabled)")?.focus();}, []);
  useEffect(() => {
    if (!autoTasks || issued) return;
    let alive = true;
    setEligibleReady(false); setEligibleUsers([]); setEligibleError("");
    api<DirectoryUser[]>(`${BASE}/responsibles?department=${department}`)
      .then(list => {if (alive) {
        setEligibleUsers(list); setEligibleReady(true);
        setResponsible(current => list.some(u => u.id === current) ? current : "none");
      }})
      .catch(e => {if (alive) setEligibleError(message(e));});
    return () => {alive=false;};
  }, [autoTasks, department, issued, linksRetry]);
  useEffect(() => {
    let alive = true;
    setLinksReady(false);
    Promise.all([api<DirectoryUser[]>("/api/v1/users/directory"), client ? api<Equipment[]>(`/api/v1/clients/${client}/equipment`) : Promise.resolve([])])
      .then(([u,e]) => {if (alive) {setUsers(u);setEquipment(e);setLinksReady(true);}})
      .catch(e => {if (alive) setError(message(e));});
    return () => {alive=false;};
  }, [client, linksRetry]);
  useEffect(() => {
    if (clientId || plan) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      api<ClientList>(`/api/v1/clients?limit=20&sort=name&q=${encodeURIComponent(query)}`).then(v => {if(alive) setClients(v);}).catch(e => {if(alive) setError(message(e));});
    }, 250);
    return () => {alive=false;window.clearTimeout(timer);};
  }, [query, clientId, plan]);
  async function submit(e: FormEvent) {
    e.preventDefault(); if (busy || !client) return;
    setBusy(true);setError("");
    try {
      await api(plan ? `${BASE}/${plan.id}` : BASE, {method: plan ? "PUT" : "POST", body:JSON.stringify({
        client_id:client, title, next_date:nextDate, interval_months:Number(interval), prepare_days:Number(prepare),
        equipment_id: equipmentId === "none" ? null : equipmentId, responsible_id:responsible === "none" ? null : responsible,
        checklist:checklist.split("\n").map(s => s.trim()).filter(Boolean), note, auto_tasks:autoTasks, department:autoTasks ? department : plan?.department || null,
        ...(plan ? {version:plan.version,status} : {}),
      })});
      await onSaved();
    } catch(e) {setError(message(e));} finally {setBusy(false);}
  }
  return <form ref={formRef} className="clients-form" onSubmit={submit} onKeyDown={e => {if(e.key === "Escape" && !busy) {e.stopPropagation();onCancel();}}}>
    <h3>{plan ? "Изменить расписание" : "Новая плановая работа"}</h3>
    <fieldset disabled={busy} className="maintenance-fieldset"><div className="clients-form__grid">
      <label className="clients-field clients-field--wide">Работа<input ref={titleRef} disabled={issued} className="input" required maxLength={255} value={title} onChange={e => setTitle(e.target.value)} placeholder="Например, техническое обслуживание кассы" /></label>
      {clientId || plan ? <div className="clients-field">Клиент<p>{plan?.client_name || clientName}</p></div> : <div className="clients-field clients-field--wide">
        <label>Поиск клиента<input className="input" type="search" value={query} onChange={e => {setQuery(e.target.value);setClient("");setEquipmentId("none");}} /></label>
        <Select aria-label="Клиент" value={client || "none"} options={[{value:"none",label:"Выберите клиента"}, ...(clients?.items || []).map(c => ({value:c.id,label:c.name}))]} onChange={v => {setClient(v === "none" ? "" : v);setEquipmentId("none");}} />
        {clients && clients.total > 20 ? <small className="muted">Уточните название, чтобы найти нужного клиента.</small> : null}
      </div>}
      <label className="clients-field">Оборудование<Select disabled={issued} aria-label="Оборудование" value={equipmentId} options={[{value:"none",label:"Без привязки к оборудованию"}, ...equipment.filter(e => e.status !== "decommissioned" || e.id === plan?.equipment_id).map(e => ({value:e.id,label:`${e.name}${e.serial_number ? ` / ${e.serial_number}` : ""}`}))]} onChange={setEquipmentId} /></label>
      <label className="clients-field">{autoTasks ? "Ответственный (обязательно)" : "Ответственный"}<Select disabled={issued || (autoTasks && !eligibleReady)} aria-label={autoTasks ? "Ответственный (обязательно)" : "Ответственный"} value={responsible} options={[{value:"none",label:autoTasks ? "Выберите ответственного" : "Не назначен"}, ...(autoTasks && !issued ? eligibleUsers : users).map(u => ({value:u.id,label:u.name}))]} onChange={setResponsible} />
        {autoTasks && !issued ? <small role="status" className="muted">{!eligibleReady ? "Проверяем доступ сотрудников к отделу…" : !eligibleUsers.length ? "В этом отделе нет доступных исполнителей. Выберите другой отдел или настройте доступ сотрудника." : responsible === "none" ? "Выберите исполнителя, чтобы сохранить расписание." : "Показаны сотрудники с правом работать с заявками выбранного отдела."}</small> : null}
      </label>
      <label className="clients-field">Дата работы<input disabled={issued} className="input" type="date" required min="2000-01-01" max="2099-12-31" value={nextDate} onChange={e => setNextDate(e.target.value)} /></label>
      <label className="clients-field">Повторение<Select disabled={issued} aria-label="Повторение" value={interval} options={INTERVALS} onChange={setInterval} /></label>
      <label className="clients-field">{autoTasks ? "Создать заявку за" : "Начать подготовку за"}<input className="input" type="number" required min={0} max={90} value={prepare} onChange={e => setPrepare(e.target.value)} /><small className="muted">Дней до работы. {issued ? "Применяется к следующей работе." : `${autoTasks ? "Дата создания заявки" : "Дата начала подготовки"}: ${maintenancePreparationDate(nextDate, Number(prepare)) || "укажите дату работы"}.`}</small></label>
      <label className="clients-check clients-field--wide"><input type="checkbox" checked={autoTasks} onChange={e => setAutoTasks(e.target.checked)} />Создавать заявки автоматически</label>
      {autoTasks ? <label className="clients-field">Отдел для заявки<Select disabled={issued} aria-label="Отдел для заявки" value={department} options={MAINTENANCE_DEPARTMENTS} onChange={setDepartment} /><small className="muted">Выберите ответственного с доступом к этому отделу.</small></label> : null}
      {issued ? <p className="muted clients-field--wide">{plan?.issue?.task_url ? "Заявка создана." : "Заявка отправляется. Ждём подтверждения."} До её завершения можно изменить срок подготовки, выключить автоматическое создание следующих заявок или поставить расписание на паузу.</p> : null}
      {plan ? <label className="clients-field">Состояние<Select aria-label="Состояние" value={status} options={[{value:"active",label:"Активно"},{value:"paused",label:"На паузе"}, ...(!issued ? [{value:"archived",label:"В архиве"}] : [])]} onChange={setStatus} /></label> : null}
      <label className="clients-field clients-field--wide">Чек-лист<textarea disabled={issued} className="input" rows={4} value={checklist} onChange={e => setChecklist(e.target.value)} placeholder="Каждый пункт с новой строки" /><small className="muted">До 50 пунктов, до 255 символов в каждом.</small></label>
      <label className="clients-field clients-field--wide">Примечание<textarea disabled={issued} className="input" rows={2} maxLength={5000} value={note} onChange={e => setNote(e.target.value)} /></label>
    </div></fieldset>
    {error ? <p role="alert" className="error">{error}</p> : null}
    {eligibleError ? <div role="alert"><p className="error">{eligibleError}</p><button type="button" className="btn btn-ghost" onClick={() => setLinksRetry(n => n+1)}>Повторить проверку исполнителей</button></div> : null}
    {!linksReady && error ? <button className="btn btn-ghost" type="button" onClick={() => {setError("");setLinksRetry(n => n+1);}}>Повторить загрузку данных</button> : null}
    <div className="clients-form__actions"><button type="submit" className="btn btn-primary" disabled={busy || !client || !title.trim() || !linksReady || (autoTasks && !issued && (!eligibleReady || responsible === "none"))}>{busy ? "Сохранение…" : "Сохранить расписание"}</button><button className="btn btn-ghost" type="button" disabled={busy} onClick={onCancel}>Отмена</button></div>
  </form>;
}

function PlanDetails({plan, onClose, onSaved}: {plan:MaintenancePlan; onClose:() => void; onSaved:(text:string) => Promise<void>}) {
  const [editing,setEditing] = useState(false);
  const [completing,setCompleting] = useState(false);
  const [history,setHistory] = useState<{items: MaintenanceHistory[];total:number} | null>(null);
  const [error,setError] = useState("");
  const [loading,setLoading] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const editTrigger = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  useEffect(() => {
    if (!editing && wasEditing.current) editTrigger.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  useEffect(() => {panel.current?.focus();}, []);
  async function loadHistory(more=false) {
    setLoading(true);setError("");
    try {
      const h = await api<{items: MaintenanceHistory[];total:number}>(`${BASE}/${plan.id}/history?offset=${more ? history?.items.length || 0 : 0}`);
      setHistory(previous => more && previous ? {...h,items:[...previous.items,...h.items]} : h);
    } catch(e) {setError(message(e));} finally {setLoading(false);}
  }
  if(editing) return <PlanForm plan={plan} onCancel={() => setEditing(false)} onSaved={() => onSaved("Расписание сохранено.")} />;
  return <div ref={panel} tabIndex={-1} className="maintenance-details" aria-label={plan.title}>
    <div className="client-card__section-head"><h3>{plan.title}</h3><button className="btn btn-ghost" type="button" onClick={onClose}>Закрыть</button></div>
    <p>{maintenanceDate(plan.next_date)}. {MAINTENANCE_STATES[plan.state]}. {INTERVALS.find(i=>Number(i.value)===plan.interval_months)?.label}.</p>
    {plan.responsible_name ? <p>Ответственный: {plan.responsible_name}</p> : null}
    {plan.equipment_name ? <p>{plan.equipment_name}</p> : null}
    {plan.note ? <p className="maintenance-note">{plan.note}</p> : null}
    {plan.checklist.length && !completing ? <ul>{plan.checklist.map((c,i)=><li key={i}>{c}</li>)}</ul> : null}
    <p className="muted">{maintenanceTaskStatus(plan)}</p>
    {plan.auto_tasks ? <p>Отдел: {MAINTENANCE_DEPARTMENTS.find(d => d.value === plan.department)?.label}.</p> : null}
    {plan.issue?.task_url && plan.issue.task_state !== "missing" ? <p><Link href={plan.issue.task_url}>Открыть заявку</Link>{plan.issue.task_state === "checklist_pending" ? ". Для завершения отметьте весь исходный чек-лист в заявке." : null}</p> : plan.issue && plan.issue.task_state !== "missing" ? <p className="muted">Заявка ожидает отправки.</p> : null}
    {plan.automation_error ? <p role="alert" className="error">{plan.automation_error}</p> : null}
    <div className="clients-form__actions maintenance-actions">
      {plan.can_edit && plan.status === "active" && (!plan.issue || plan.issue.task_state === "missing") && !completing ? <button className="btn btn-primary" onClick={() => setCompleting(true)}>Зафиксировать выполнение</button> : null}
      {plan.can_edit && plan.status !== "completed" && !completing ? <button ref={editTrigger} className="btn btn-ghost" onClick={() => setEditing(true)}>Изменить расписание</button> : null}
      <button className="btn btn-ghost" disabled={loading} onClick={() => void loadHistory()}>История выполнений</button>
    </div>
    {completing ? <CompleteForm plan={plan} onCancel={() => setCompleting(false)} onSaved={onSaved} /> : null}
    {error ? <p className="error" role="alert">{error}</p> : null}
    {history ? <section aria-label="История выполнений"><h4>История выполнений</h4>{!history.total ? <p className="muted">Выполнения ещё не зафиксированы.</p> : null}<ol className="maintenance-history">{history.items.map(h=><li key={h.id}>
      <strong>{maintenanceDate(h.completed_date)}. {h.snapshot.title}</strong>
      <p className="muted">Плановая дата: {maintenanceDate(h.scheduled_date)}. {h.snapshot.source === "tasks" ? `Из заявки Tasks. Завершил: ${h.snapshot.completed_by_name || "Система"}.` : `Зафиксировал: ${h.recorded_by_name}.`}</p>
      {h.snapshot.task_id ? <Link href={`/tasks?card=${h.snapshot.task_id}&department=${h.snapshot.department}`}>Заявка на выполнение</Link> : null}
      {h.snapshot.responsible_name ? <p>Ответственный: {h.snapshot.responsible_name}</p> : null}
      {h.snapshot.equipment_name ? <p>{h.snapshot.equipment_name}</p> : null}
      {h.snapshot.checklist.length ? <ul>{h.snapshot.checklist.map((s,i)=><li key={i}>{s}</li>)}</ul> : null}
      {h.note ? <p className="maintenance-note">{h.note}</p> : null}
    </li>)}</ol>{history.items.length < history.total ? <button className="btn btn-ghost" disabled={loading} onClick={()=>void loadHistory(true)}>Показать ещё</button> : null}</section> : null}
  </div>;
}

function CompleteForm({plan,onCancel,onSaved}: {plan:MaintenancePlan;onCancel:()=>void;onSaved:(s:string)=>Promise<void>}) {
  const [checked,setChecked] = useState<number[]>([]);
  const [completedDate,setCompletedDate] = useState(maintenanceToday());
  const [note,setNote] = useState("");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  async function submit(e:FormEvent) {
    e.preventDefault();if(busy)return;setBusy(true);setError("");
    try {
      const result = await api<MaintenancePlan>(`${BASE}/${plan.id}/complete`,{method:"POST",body:JSON.stringify({version:plan.version,scheduled_date:plan.next_date,completed_date:completedDate,checked,note})});
      await onSaved(result.status === "completed" ? "Разовая работа выполнена." : `Выполнение записано. Следующая дата: ${maintenanceDate(result.next_date)}.`);
    } catch(e){setError(message(e));} finally{setBusy(false);}
  }
  return <form className="clients-form" onSubmit={submit}><h4>Зафиксировать выполнение</h4>
    <fieldset disabled={busy} className="maintenance-fieldset">
      {plan.checklist.map((s,i)=><label className="clients-check" key={i}><input type="checkbox" checked={checked.includes(i)} onChange={e=>setChecked(v=>e.target.checked?[...v,i]:v.filter(n=>n!==i))} />{s}</label>)}
      <label>Дата выполнения<input autoFocus className="input" type="date" required min="2000-01-01" max={maintenanceToday()} value={completedDate} onChange={e=>setCompletedDate(e.target.value)} /></label>
      <label>Результат работы<textarea className="input" rows={3} maxLength={5000} value={note} onChange={e=>setNote(e.target.value)} /></label>
      {plan.interval_months > 0 ? <p className="muted">Следующая работа будет запланирована от {maintenanceDate(plan.next_date)} с прежней периодичностью.</p> : null}
    </fieldset>
    {error ? <p className="error" role="alert">{error}</p> : null}
    <div className="clients-form__actions"><button type="submit" className="btn btn-primary" disabled={busy || checked.length!==plan.checklist.length}>{busy?"Сохранение…":"Подтвердить выполнение"}</button><button type="button" className="btn btn-ghost" disabled={busy} onClick={onCancel}>Отмена</button></div>
  </form>;
}
