"use client";

import { useId, useState } from "react";
import type { CardData } from "@/lib/tasks/types";
import { utcIsoToLocalParts } from "@/lib/tasks/utils";
import styles from "./CalendarAgenda.module.css";

type WorkBlock = NonNullable<CardData["workBlock"]>;

function inputValue(iso?: string) {
  const local = iso ? utcIsoToLocalParts(iso) : null;
  return local ? `${local.date}T${local.time}` : "";
}

export function WorkBlockEditor({ block, saving, onSave }: {
  block: WorkBlock | null;
  saving: boolean;
  onSave: (block: WorkBlock | null) => void;
}) {
  const [starts, setStarts] = useState(() => inputValue(block?.startsAt));
  const [ends, setEnds] = useState(() => inputValue(block?.endsAt));
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState(false);
  const formId = useId();
  const format = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const label = block
    ? `Рабочий блок: ${format.formatRange(new Date(block.startsAt), new Date(block.endsAt))}`
    : "Запланировать время";

  return (
    <div>
    <button className="btn-ghost" type="button" aria-expanded={expanded} aria-controls={formId} onClick={() => setExpanded((open) => !open)}>
      {label}
    </button>
    <div id={formId} hidden={!expanded}>
    <form className={`cm-card ${styles.editor}`} aria-label="Рабочий блок" onSubmit={(event) => {
      event.preventDefault();
      const from = new Date(starts);
      const to = new Date(ends);
      const duration = to.getTime() - from.getTime();
      if (!(duration > 0 && duration <= 86_400_000)) {
        setError("Укажи интервал до 24 часов с окончанием позже начала.");
        return;
      }
      if (inputValue(from.toISOString()) !== starts || inputValue(to.toISOString()) !== ends) {
        setError("Этого времени нет в твоём часовом поясе. Выбери другое.");
        return;
      }
      setError("");
      onSave({ startsAt: from.toISOString(), endsAt: to.toISOString() });
    }}>
      <h3 className="cm-title">Рабочий блок</h3>
      <label>Начало<input className="input" type="datetime-local" required value={starts} onChange={(event) => setStarts(event.target.value)} /></label>
      <label>Конец<input className="input" type="datetime-local" required value={ends} onChange={(event) => setEnds(event.target.value)} /></label>
      {error ? <p role="alert">{error}</p> : null}
      <div className={styles.actions}>
        <button className="btn-ghost" type="submit" disabled={saving}>Сохранить время</button>
        {block ? <button className="btn-ghost" type="button" disabled={saving} onClick={() => {
          setStarts("");
          setEnds("");
          setError("");
          onSave(null);
        }}>Убрать блок</button> : null}
      </div>
    </form>
    </div>
    </div>
  );
}
