"use client";

import { useEffect, useRef, useState } from "react";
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
  item: Item; index: number; count: number; run: (action: () => Result) => Promise<boolean>;
}) {
  const [title, setTitle] = useState(item.title);
  const dirty = useRef(false);
  const currentTitle = useRef(title);
  currentTitle.current = title;
  const latest = useRef({ item, onRename, onMove, onDelete, onToggle });
  latest.current = { item, onRename, onMove, onDelete, onToggle };
  const pending = useRef<{ title: string; result: Promise<boolean> } | null>(null);
  const [renameError, setRenameError] = useState(false);
  useEffect(() => { if (!dirty.current) setTitle(item.title); }, [item.title]);
  function save(): Promise<boolean> {
    const next = currentTitle.current.trim();
    if (!next) { setRenameError(true); return Promise.resolve(false); }
    if (pending.current?.title === next) return pending.current.result;
    if (!dirty.current) return Promise.resolve(true);
    const result = run(() => latest.current.onRename(item.id, next)).then((ok) => {
      if (currentTitle.current.trim() === next) {
        setRenameError(!ok);
        if (ok) { dirty.current = false; setTitle(next); }
      }
      if (pending.current?.result === result) pending.current = null;
      return ok;
    });
    pending.current = { title: next, result };
    return result;
  }
  async function afterSave(action: () => Result) {
    if (await save()) await run(action);
  }
  return <li className={styles.row}>
    {onToggle ? <label className={styles.check}>
      <input type="checkbox" checked={item.done ?? false} disabled={disabled} aria-label={item.title}
        onChange={(e) => { const done = e.target.checked; void afterSave(() => latest.current.onToggle?.(item.id, done)); }} />
    </label> : null}
    <div className={styles.content}>
      <textarea rows={1} className={`${styles.title} ${item.done ? styles.done : ""}`} value={title} maxLength={200}
        aria-label={`Текст пункта ${index + 1}`} disabled={disabled}
        onChange={(e) => { dirty.current = true; setTitle(e.target.value); }}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); dirty.current = false; setRenameError(false); setTitle(item.title); }
        }}
        aria-invalid={renameError || undefined}
        onBlur={() => void save()} />
      {renameError ? <div className={styles.error} role="alert">
        <span>{title.trim() ? "Текст не сохранён." : "Введите текст пункта."}</span>
        <button type="button" className="btn-ghost" disabled={disabled} onClick={() => void save()}>Повторить</button>
      </div> : null}
      {item.done && item.completedByName && item.completedAt ? <small className={styles.mark}>
        {item.completedByName}, {new Date(item.completedAt > 1e12 ? item.completedAt : item.completedAt * 1000).toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}
      </small> : null}
    </div>
    <div className={styles.actions}>
      <button type="button" className="board-icon-btn" disabled={disabled || index === 0}
        aria-label={`Поднять пункт ${index + 1}`} title="Выше" onClick={() => void afterSave(() => latest.current.onMove(item.id, -1))}>↑</button>
      <button type="button" className="board-icon-btn" disabled={disabled || index === count - 1}
        aria-label={`Опустить пункт ${index + 1}`} title="Ниже" onClick={() => void afterSave(() => latest.current.onMove(item.id, 1))}>↓</button>
      <button type="button" className="board-icon-btn" disabled={disabled}
        aria-label={`Удалить пункт ${index + 1}`} title="Удалить пункт" onClick={() => void afterSave(() => latest.current.onDelete(item.id))}>×</button>
    </div>
  </li>;
}

export function ChecklistEditor(props: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  async function run(action: () => Result): Promise<boolean> {
    const next = queue.current.then(async () => {
      if (props.disabled) return false;
      setBusy(true);
      setError("");
      try {
        const ok = await action() !== false;
        if (!ok) setError("Не удалось сохранить изменение. Повторите попытку.");
        return ok;
      } catch { setError("Не удалось сохранить изменение. Повторите попытку."); return false; }
      finally { setBusy(false); }
    });
    queue.current = next;
    return next;
  }
  return <>
    <ul className={styles.list} aria-label="Пункты чек-листа" aria-busy={busy}>
      {props.items.map((item, index) => <ItemRow key={item.id} {...props} item={item} index={index}
        count={props.items.length} disabled={props.disabled} run={run} />)}
    </ul>
    {error ? <p className="board-field__error" role="alert">{error}</p> : null}
  </>;
}
