"use client";

import { useEffect, useState } from "react";
import { tasksFetch } from "@/lib/tasks/api";
import styles from "./ProcessSettings.module.css";

type Policy = { requireAssignee: boolean; requireDueDate: boolean; requireDueDateReason: boolean;
  staleEnabled: boolean; staleDays: number; remindersEnabled: boolean; reminderDaysBefore: number; overdueRemindersEnabled: boolean; reminderAssignees: boolean; reminderAuthor: boolean; overdueAssignees: boolean; overdueAuthor: boolean };

export function ProcessSettings() {
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => { void tasksFetch("process-policy").then(r => r.ok ? r.json() : null).then(data => {
    if (data) { setPolicy(data.policy); setCanEdit(data.canEdit); }
  }).catch(() => setMessage("Не удалось загрузить настройки")); }, []);
  if (!canEdit || !policy) return null;
  function toggle(key: keyof Policy, value: boolean | number) { setPolicy(p => p ? { ...p, [key]: value } : p); setMessage(""); }
  async function save() {
    setSaving(true); setMessage("");
    try {
      const res = await tasksFetch("process-policy", { method: "PUT", body: JSON.stringify(policy) });
      if (!res.ok) throw new Error();
      setMessage("Настройки сохранены");
      window.dispatchEvent(new Event("task-policy-changed"));
    } catch { setMessage("Не удалось сохранить настройки"); }
    finally { setSaving(false); }
  }
  return <section className={styles.settings} aria-labelledby="rules-title">
    <header className={styles.header}><h1 id="rules-title">Правила задач</h1><p>Настройки для всей организации</p></header>
    <div className={styles.panel}>
      <div className={styles.intro}>Правила применяются ко всем отделам организации.</div>
      <h2>Работа с задачами</h2>
      <label><input type="checkbox" checked={policy.requireAssignee} onChange={e => toggle("requireAssignee", e.target.checked)} /> Исполнитель обязателен при взятии в работу</label>
      <label><input type="checkbox" checked={policy.requireDueDate} onChange={e => toggle("requireDueDate", e.target.checked)} /> Срок обязателен при взятии в работу</label>
      <label><input type="checkbox" checked={policy.requireDueDateReason} onChange={e => toggle("requireDueDateReason", e.target.checked)} /> Причина переноса срока обязательна</label>
      <h2>Контроль и напоминания</h2>
      <label><input type="checkbox" checked={policy.staleEnabled} onChange={e => toggle("staleEnabled", e.target.checked)} /> Подсвечивать задачи без обновлений</label>
      {policy.staleEnabled && <label>Дней без обновлений <input type="number" min={1} max={365} value={policy.staleDays} onChange={e => toggle("staleDays", Number(e.target.value))} /></label>}
      <label><input type="checkbox" checked={policy.remindersEnabled} onChange={e => toggle("remindersEnabled", e.target.checked)} /> Напоминать о сроке</label>
      {policy.remindersEnabled && <label>За сколько дней <input type="number" min={0} max={30} value={policy.reminderDaysBefore} onChange={e => toggle("reminderDaysBefore", Number(e.target.value))} /></label>}
      {policy.remindersEnabled && <div className={styles.group}>
        <span>Кому напоминать о сроке</span>
        <label><input type="checkbox" checked={policy.reminderAssignees} onChange={e => toggle("reminderAssignees", e.target.checked)} /> Исполнителям</label>
        <label><input type="checkbox" checked={policy.reminderAuthor} onChange={e => toggle("reminderAuthor", e.target.checked)} /> Автору</label>
      </div>}
      <label><input type="checkbox" checked={policy.overdueRemindersEnabled} onChange={e => toggle("overdueRemindersEnabled", e.target.checked)} /> Напоминать о просрочке</label>
      {policy.overdueRemindersEnabled && <div className={styles.group}>
        <span>Кому сообщать о просрочке</span>
        <label><input type="checkbox" checked={policy.overdueAssignees} onChange={e => toggle("overdueAssignees", e.target.checked)} /> Исполнителям; при отсутствии исполнителя - автору</label>
        <label><input type="checkbox" checked={policy.overdueAuthor} onChange={e => toggle("overdueAuthor", e.target.checked)} /> Автору</label>
      </div>}
      <div className={styles.footer}>
        <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void save()}>Сохранить</button>
        <span role="status">{message}</span>
      </div>
    </div>
  </section>;
}
