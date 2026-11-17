"use client";

import { useId, useRef, useState } from "react";
import { CHECKLIST_TEMPLATES } from "@/lib/tasks/checklist-templates";
import styles from "./ChecklistEditor.module.css";

export function ChecklistTemplates({ titles, disabled, onApply }: {
  titles: string[];
  disabled?: boolean;
  onApply: (titles: string[]) => Promise<number | null> | number | null;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const existing = new Set(titles.map((t) => t.trim().toLocaleLowerCase("ru-RU")));
  return <div className={styles.templates} onKeyDown={(e) => {
    if (e.key === "Escape" && open) {
      e.preventDefault(); e.stopPropagation(); setOpen(false); trigger.current?.focus({ preventScroll: true });
    }
  }}>
    <button ref={trigger} type="button" className="btn-ghost" disabled={disabled || busy} aria-expanded={open}
      aria-controls={id} onClick={() => setOpen((v) => !v)}>Добавить из шаблона {open ? "▴" : "▾"}</button>
    {open ? <div id={id} className={styles.templateList} role="group" aria-label="Шаблоны чек-листа">
      {CHECKLIST_TEMPLATES.map((tpl) => {
        const missing = tpl.items.filter((t) => !existing.has(t.trim().toLocaleLowerCase("ru-RU")));
        return <button key={tpl.id} type="button" className={styles.templateOption} disabled={disabled || busy}
          onClick={async () => {
            if (!missing.length) { setMessage(`«${tpl.title}»: все пункты уже есть в чек-листе.`); return; }
            setBusy(true);
            setMessage("Добавляем пункты…");
            try {
              const count = await onApply(missing);
              setMessage(count === null ? "Не удалось добавить пункты. Выберите шаблон ещё раз." :
                count === 0 ? `«${tpl.title}»: все пункты уже есть в чек-листе.` : `«${tpl.title}»: добавлено пунктов: ${count}.`);
            } catch { setMessage("Не удалось добавить пункты. Выберите шаблон ещё раз."); }
            finally { setBusy(false); }
          }}>
          <span>{tpl.title}</span>
          <small>{missing.length ? `Новых пунктов: ${missing.length}` : "Все пункты уже добавлены"}</small>
        </button>;
      })}
    </div> : null}
    <p className={styles.templateStatus} role="status" aria-live="polite">{message}</p>
  </div>;
}
