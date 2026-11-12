"use client";

import { Select } from "@/components/Select";
import type { FieldDef } from "@/lib/clients";

type Props = { def: FieldDef; value: unknown; onChange: (v: unknown) => void; disabled?: boolean };

export function CustomFieldInput({ def, value, onChange, disabled }: Props) {
  const id = `cf-${def.key}`;
  let control;
  if (def.type === "select") {
    control = (
      <Select
        value={typeof value === "string" ? value : ""}
        options={[{ value: "", label: "Не выбрано" }, ...def.options.map((o) => ({ value: o, label: o }))]}
        aria-label={def.label}
        onChange={(v) => onChange(v || null)}
      />
    );
  } else if (def.type === "bool") {
    control = (
      <input
        id={id}
        type="checkbox"
        checked={value === true}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
    );
  } else if (def.type === "number") {
    control = (
      <input
        id={id}
        className="input"
        inputMode="decimal"
        disabled={disabled}
        value={value === null || value === undefined ? "" : String(value)}
        onChange={(e) => {
          const raw = e.target.value.replace(",", ".");
          onChange(raw === "" ? null : Number.isNaN(Number(raw)) ? value : Number(raw));
        }}
      />
    );
  } else {
    control = (
      <input
        id={id}
        className="input"
        type={def.type === "date" ? "date" : "text"}
        disabled={disabled}
        value={typeof value === "string" ? value : ""}
        onChange={(e) => onChange(e.target.value === "" ? null : e.target.value)}
      />
    );
  }
  return (
    <div className="field clients-field">
      <label htmlFor={id}>{def.label}</label>
      {control}
    </div>
  );
}
