"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

function IconPencil() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 20h4L19 9l-4-4L4 16v4z" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" />
    </svg>
  );
}

/** Выпадающее окно у кнопки. Рисуется поверх таблицы, чтобы прокрутка таблицы его не обрезала. */
export function Anchored({ label, trigger, children }: {
  label: string;
  trigger: (props: { onClick: (e: React.MouseEvent) => void; open: boolean }) => ReactNode;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const place = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const width = 256;
      setPos({ top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)) });
    };
    place();
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (anchor.current?.contains(t) || menu.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  return (
    <span className="ic-anchor" ref={anchor}>
      {trigger({ open, onClick: (e) => { e.stopPropagation(); setOpen((v) => !v); } })}
      {open && pos && typeof document !== "undefined"
        ? createPortal(
            <div className="ic-menu" ref={menu} role="dialog" aria-label={label} style={{ top: pos.top, left: pos.left }}
              onClick={(e) => e.stopPropagation()}>
              {children(() => setOpen(false))}
            </div>,
            document.body,
          )
        : null}
    </span>
  );
}

export function EditButton({ label, onClick, open }: { label: string; onClick: (e: React.MouseEvent) => void; open: boolean }) {
  return (
    <button type="button" className="ic-edit" aria-label={label} title={label} aria-expanded={open} onClick={onClick}>
      <IconPencil />
    </button>
  );
}

export type Option = { value: string; label: string };

/** Выбор одного значения из списка с поиском. Если задан onCreate, введённое значение можно добавить. */
export function SinglePicker({ label, options, value, onPick, onCreate, close }: {
  label: string; options: Option[]; value: string; onPick: (v: string) => void; onCreate?: (text: string) => void; close: () => void;
}) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const shown = options.filter((o) => o.label.toLowerCase().includes(needle));
  const canCreate = !!onCreate && needle !== "" && !options.some((o) => o.label.toLowerCase() === needle);
  return (
    <div className="ic-picker">
      {options.length > 6 || onCreate ? (
        <input className="input ic-search" placeholder="Поиск" aria-label={`Поиск: ${label}`} value={q} autoFocus
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            if (shown.length === 1) { onPick(shown[0]!.value); close(); }
            else if (canCreate) { onCreate!(q.trim()); close(); }
          }} />
      ) : null}
      <div className="ic-list" role="listbox" aria-label={label}>
        {shown.map((o) => (
          <button key={o.value} type="button" role="option" aria-selected={o.value === value}
            className={`ic-option${o.value === value ? " is-selected" : ""}`}
            onClick={() => { onPick(o.value); close(); }}>{o.label}</button>
        ))}
        {canCreate ? (
          <button type="button" className="ic-option ic-option--create" onClick={() => { onCreate!(q.trim()); close(); }}>
            Добавить «{q.trim()}»
          </button>
        ) : null}
        {!shown.length && !canCreate ? <span className="tv-muted ic-none">Ничего не найдено</span> : null}
      </div>
    </div>
  );
}

/** Выбор нескольких значений. Каждое нажатие сразу сохраняется. */
export function MultiPicker({ label, options, selected, onToggle }: {
  label: string; options: Option[]; selected: Set<string>; onToggle: (v: string, on: boolean) => void;
}) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const shown = options.filter((o) => o.label.toLowerCase().includes(needle));
  return (
    <div className="ic-picker">
      {options.length > 6 ? (
        <input className="input ic-search" placeholder="Поиск" aria-label={`Поиск: ${label}`} value={q} autoFocus onChange={(e) => setQ(e.target.value)} />
      ) : null}
      <div className="ic-list" role="group" aria-label={label}>
        {shown.map((o) => (
          <label key={o.value} className="ic-check">
            <input type="checkbox" checked={selected.has(o.value)} onChange={(e) => onToggle(o.value, e.target.checked)} />
            <span>{o.label}</span>
          </label>
        ))}
        {!shown.length ? <span className="tv-muted ic-none">Ничего не найдено</span> : null}
      </div>
    </div>
  );
}
