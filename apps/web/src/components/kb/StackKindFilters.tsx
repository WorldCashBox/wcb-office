"use client";

import { STACK_KIND_FILTERS } from "@/lib/kb";

type Props = {
  value: string;
  onChange: (next: string) => void;
};

export function StackKindFilters({ value, onChange }: Props) {
  return (
    <div className="kb-stack-filters" role="group" aria-label="Фильтр по типу проекта">
      {STACK_KIND_FILTERS.map(({ id, label }) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          className={`kb-stack-filter${value === id ? " is-active" : ""}`}
          onClick={() => onChange(id)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
