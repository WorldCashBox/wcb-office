"use client";
import { useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { api } from "@/lib/api";
import type { WorkspaceConfiguration } from "@/lib/workspaces";
import styles from "./roles.module.css";

type Person = { id: string; name: string; email: string };
export default function RolesPage() {
  const [config, setConfig] = useState<WorkspaceConfiguration | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [baseline, setBaseline] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => { api<{ configuration: WorkspaceConfiguration; people: Person[] }>("/api/v1/workspaces/configuration")
    .then(r => { setConfig(r.configuration); setBaseline(JSON.stringify(r.configuration)); setPeople(r.people); }).catch(e => setError(e.message)); }, []);
  async function save() {
    setBusy(true); setError(""); setNotice("");
    try {
      const saved = await api<WorkspaceConfiguration>("/api/v1/workspaces/configuration", { method: "PUT", body: JSON.stringify(config) });
      setConfig(saved); setBaseline(JSON.stringify(saved)); setNotice("Сохранено"); window.dispatchEvent(new Event("office:workspace-changed"));
    } catch (e) { setError(e instanceof Error ? e.message : "Не удалось сохранить настройки"); }
    finally { setBusy(false); }
  }
  const dirty = config !== null && JSON.stringify(config) !== baseline;
  const visiblePeople = people.filter(p => p.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  return <Shell title="Рабочие места"><div className={styles.page}>
    <div className={styles.toolbar}>
      {people.length > 8 && <input className="input" aria-label="Найти сотрудника" placeholder="Найти сотрудника" value={query} onChange={e => setQuery(e.target.value)} />}
      <details className={styles.help}><summary aria-label="О рабочих местах">?</summary>
        <p>Рабочее место задаёт меню и вид задач. Можно выбрать несколько. Доступ к данным настраивается в разделе «Люди».</p>
      </details>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!config && !error && <p role="status">Загружаем рабочие места…</p>}
    {config && <>
      <div className={styles.list}>{visiblePeople.map(person => {
        const assigned = config.assignments[person.id] || [];
        return <details className={styles.person} key={person.id} onKeyDown={e => {
          if (e.key === "Escape") { e.currentTarget.open = false; e.currentTarget.querySelector("summary")?.focus(); }
        }}>
          <summary aria-label={`Рабочие места: ${person.name}`}>
            <span className={styles.name}>{person.name}</span>
            <span className={styles.assigned}>{config.roles.filter(r => assigned.includes(r.key)).map(r => r.title).join(", ") || "Не выбрано"}</span>
            <svg className={styles.chevron} width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.5" /></svg>
          </summary>
          <div className={styles.options} role="group" aria-label={`Рабочие места: ${person.name}`}>
            {config.roles.map(role => <button key={role.key} type="button" className={styles.option} disabled={busy}
              aria-pressed={assigned.includes(role.key)} onClick={() => {
                setNotice(""); setConfig({ ...config, assignments: { ...config.assignments,
                  [person.id]: assigned.includes(role.key) ? assigned.filter(k => k !== role.key) : [...assigned, role.key] } });
              }}>
              <span>{role.title}</span>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ visibility: assigned.includes(role.key) ? "visible" : "hidden" }}><path d="m3 8 3 3 7-7" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>)}
          </div>
        </details>;
      })}</div>
      {!people.length && <p>В организации пока нет сотрудников.</p>}
      {people.length > 0 && !visiblePeople.length && <p className="empty-hint">Сотрудник не найден.</p>}
      {dirty && <div className={styles.save}><button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "Сохраняем…" : "Сохранить"}</button></div>}
    </>}
  </div></Shell>;
}
