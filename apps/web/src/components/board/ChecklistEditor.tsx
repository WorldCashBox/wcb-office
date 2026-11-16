"use client";

import { useEffect, useState } from "react";
import styles from "./ChecklistEditor.module.css";

type Item = { id: string; title: string; done?: boolean; completedByName?: string | null; completedAt?: number | null };
type Result = boolean | void | Promise<boolean | void>;
type Props = {
  items: Item[];
  disabled?: boolean;
  onRename: (id: string, title: string) => Result;
  onMove: (id: string, offset: number) => Result;
  onDelete: (id: string) => Result;
  onToggle?: (id: string, done: boolean) => Result;
};

function ItemRow({ item, index, count, disabled, run, onRename, onMove, onDelete, onToggle }: Props & {
  item: Item; index: number; count: number; run: (action: () => Result) => Promise<void>;
}) {
  const [title, setTitle] = useState(item.title);
  useEffect(() => setTitle(item.title), [item.title]);
  return <li className={styles.row}>
    {onToggle ? <input type="checkbox" checked={item.done ?? false} disabled={disabled}
      aria-label={item.title} onChange={(e) => void run(() => onToggle(item.id, e.target.checked))} /> : null}
    <div className={styles.content}>
      <textarea rows={1} className={`${styles.title} ${item.done ? styles.done : ""}`} value={title} maxLength={200}
        aria-label={`Текст пункта ${index + 1}`} disabled={disabled}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setTitle(item.title); }
        }}
        onBlur={() => {
          const next = title.trim();
          if (!next) { setTitle(item.title); return; }
          setTitle(next);
          if (next !== item.title) void run(async () => {
            const ok = await onRename(item.id, next);
            if (ok === false) setTitle(item.title);
          });
        }} />
      {item.done && item.completedByName && item.completedAt ? <small className={styles.mark}>
        {item.completedByName}, {new Date(item.completedAt > 1e12 ? item.completedAt : item.completedAt * 1000).toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}
      </small> : null}
    </div>
    <div className={styles.actions}>
      <button type="button" className="board-icon-btn" disabled={disabled || index === 0}
        aria-label={`Поднять пункт ${index + 1}`} title="Выше" onClick={() => void run(() => onMove(item.id, -1))}>↑</button>
      <button type="button" className="board-icon-btn" disabled={disabled || index === count - 1}
        aria-label={`Опустить пункт ${index + 1}`} title="Ниже" onClick={() => void run(() => onMove(item.id, 1))}>↓</button>
      <button type="button" className="board-icon-btn" disabled={disabled}
        aria-label={`Удалить пункт ${index + 1}`} title="Удалить пункт" onClick={() => void run(() => onDelete(item.id))}>×</button>
    </div>
  </li>;
}

export function ChecklistEditor(props: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(action: () => Result) {
    if (busy || props.disabled) return;
    setBusy(true);
    setError("");
    try { if (await action() === false) setError("Не удалось сохранить пункт. Повторите попытку."); }
    catch { setError("Не удалось сохранить пункт. Повторите попытку."); }
    finally { setBusy(false); }
  }
  return <>
    <ul className={styles.list} aria-label="Пункты чек-листа" aria-busy={busy}>
      {props.items.map((item, index) => <ItemRow key={item.id} {...props} item={item} index={index}
        count={props.items.length} disabled={props.disabled || busy} run={run} />)}
    </ul>
    {error ? <p className="board-field__error" role="alert">{error}</p> : null}
  </>;
}
