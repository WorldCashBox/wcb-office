"use client";

import { FormEvent, useState } from "react";
import { Select } from "@/components/Select";
import { api } from "@/lib/api";
import { FIELD_TYPE_LABEL, type FieldDef } from "@/lib/clients";

type Props = { fields: FieldDef[]; onChanged: () => Promise<void> };

const TYPES = Object.entries(FIELD_TYPE_LABEL).map(([value, label]) => ({ value, label }));

function parseOptions(raw: string): string[] {
  return raw
    .split(/[\n,]/)
    .map((x) => x.trim())
    .filter(Boolean);
}

/** Latin key from the Russian label: stable, readable, never shown to people. */
function keyFromLabel(label: string): string {
  const map: Record<string, string> = {
    а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m",
    н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "c", ч: "ch", ш: "sh", щ: "sch",
    ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
  };
  const base = label
    .toLowerCase()
    .split("")
    .map((ch) => map[ch] ?? ch)
    .join("")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return /^[a-z]/.test(base) ? base : `f_${base || Date.now().toString(36)}`;
}

export function FieldsEditor({ fields, onChanged }: Props) {
  const [label, setLabel] = useState("");
  const [type, setType] = useState("text");
  const [section, setSection] = useState("");
  const [options, setOptions] = useState("");
  const [engineer, setEngineer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (busy || !label.trim()) return;
    setBusy(true);
    setError("");
    try {
      let key = keyFromLabel(label);
      const taken = new Set(fields.map((f) => f.key));
      while (taken.has(key)) key = `${key}_2`;
      await api("/api/v1/clients/fields", {
        method: "POST",
        body: JSON.stringify({
          key,
          label: label.trim(),
          type,
          section: section.trim(),
          options: type === "select" ? parseOptions(options) : [],
          engineer_visible: engineer,
          position: fields.length,
        }),
      });
      setLabel("");
      setSection("");
      setOptions("");
      setEngineer(false);
      setType("text");
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось добавить поле");
    } finally {
      setBusy(false);
    }
  }

  async function remove(f: FieldDef) {
    if (!window.confirm(`Убрать поле «${f.label}»? Значения у клиентов сохранятся, но показываться не будут.`)) return;
    try {
      await api(`/api/v1/clients/fields/${f.id}`, { method: "DELETE" });
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось убрать поле");
    }
  }

  return (
    <div className="clients-fields">
      {fields.length === 0 ? <p className="muted">Дополнительных полей пока нет.</p> : null}
      {fields.length > 0 ? (
        <ul className="clients-fields__list">
          {fields.map((f) =>
            editingId === f.id ? (
              <li key={f.id}>
                <FieldEditRow
                  field={f}
                  onDone={async () => {
                    setEditingId(null);
                    await onChanged();
                  }}
                  onCancel={() => setEditingId(null)}
                />
              </li>
            ) : (
              <li key={f.id}>
                <div>
                  <strong>{f.label}</strong>
                  <span className="muted">
                    {" "}
                    {FIELD_TYPE_LABEL[f.type]}
                    {f.section ? `, раздел «${f.section}»` : ""}
                    {f.engineer_visible ? ", виден инженеру в заявке" : ""}
                  </span>
                  {f.type === "select" && f.options.length ? <div className="muted">{f.options.join(", ")}</div> : null}
                </div>
                <div className="clients-fields__actions">
                  <button className="btn btn-ghost" type="button" onClick={() => setEditingId(f.id)}>
                    Изменить
                  </button>
                  <button className="btn btn-ghost" type="button" onClick={() => void remove(f)}>
                    Убрать
                  </button>
                </div>
              </li>
            ),
          )}
        </ul>
      ) : null}

      <form className="clients-form" onSubmit={add} aria-label="Новое поле">
        <div className="clients-form__grid">
          <div className="field clients-field clients-field--wide">
            <label htmlFor="nf-label">Название поля</label>
            <input id="nf-label" className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Например, сегмент" />
          </div>
          <div className="field clients-field">
            <label>Что вводят</label>
            <Select value={type} aria-label="Что вводят" options={TYPES} onChange={setType} />
          </div>
          <div className="field clients-field">
            <label htmlFor="nf-section">Раздел в карточке</label>
            <input id="nf-section" className="input" value={section} onChange={(e) => setSection(e.target.value)} placeholder="Например, коммерция" />
          </div>
          {type === "select" ? (
            <div className="field clients-field clients-field--wide">
              <label htmlFor="nf-options">Варианты через запятую</label>
              <input id="nf-options" className="input" value={options} onChange={(e) => setOptions(e.target.value)} placeholder="Малый бизнес, Средний бизнес" />
            </div>
          ) : null}
          <label className="clients-check clients-field--wide">
            <input type="checkbox" checked={engineer} onChange={(e) => setEngineer(e.target.checked)} /> Показывать инженеру в заявке
          </label>
        </div>
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="clients-form__actions">
          <button className="btn btn-primary" type="submit" disabled={busy || !label.trim() || (type === "select" && !parseOptions(options).length)}>
            Добавить поле
          </button>
        </div>
      </form>
    </div>
  );
}

function FieldEditRow({ field, onDone, onCancel }: { field: FieldDef; onDone: () => Promise<void>; onCancel: () => void }) {
  const [label, setLabel] = useState(field.label);
  const [section, setSection] = useState(field.section);
  const [options, setOptions] = useState(field.options.join(", "));
  const [engineer, setEngineer] = useState(field.engineer_visible);
  const [error, setError] = useState("");

  async function save(e: FormEvent) {
    e.preventDefault();
    try {
      await api(`/api/v1/clients/fields/${field.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          label: label.trim(),
          section: section.trim(),
          engineer_visible: engineer,
          ...(field.type === "select" ? { options: parseOptions(options) } : {}),
        }),
      });
      await onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить");
    }
  }

  return (
    <form className="clients-form" onSubmit={save} aria-label={`Изменить поле ${field.label}`}>
      <div className="clients-form__grid">
        <div className="field clients-field">
          <label htmlFor={`ef-label-${field.id}`}>Название поля</label>
          <input id={`ef-label-${field.id}`} className="input" value={label} onChange={(e) => setLabel(e.target.value)} required />
        </div>
        <div className="field clients-field">
          <label htmlFor={`ef-section-${field.id}`}>Раздел в карточке</label>
          <input id={`ef-section-${field.id}`} className="input" value={section} onChange={(e) => setSection(e.target.value)} />
        </div>
        {field.type === "select" ? (
          <div className="field clients-field clients-field--wide">
            <label htmlFor={`ef-options-${field.id}`}>Варианты через запятую</label>
            <input id={`ef-options-${field.id}`} className="input" value={options} onChange={(e) => setOptions(e.target.value)} />
          </div>
        ) : null}
        <label className="clients-check clients-field--wide">
          <input type="checkbox" checked={engineer} onChange={(e) => setEngineer(e.target.checked)} /> Показывать инженеру в заявке
        </label>
      </div>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="clients-form__actions">
        <button className="btn btn-primary" type="submit" disabled={!label.trim()}>
          Сохранить
        </button>
        <button className="btn btn-ghost" type="button" onClick={onCancel}>
          Отмена
        </button>
      </div>
    </form>
  );
}
