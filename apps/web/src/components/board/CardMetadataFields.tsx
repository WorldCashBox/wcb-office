"use client";

import { Select } from "@/components/Select";
import type { CustomFieldData, TagData } from "@/lib/tasks/types";
import type { CSSProperties } from "react";

type Props = {
  tags: TagData[];
  fields: CustomFieldData[];
  tagIds: string[];
  values: Record<string, string>;
  onTagsChange: (ids: string[]) => void;
  onValueChange: (fieldId: string, value: string) => void;
  onValueCommit?: (fieldId: string, value: string) => void;
};

export function CardMetadataFields({
  tags,
  fields,
  tagIds,
  values,
  onTagsChange,
  onValueChange,
  onValueCommit,
}: Props) {
  const visibleTags = tags.filter((tag) => !tag.archived || tagIds.includes(tag.id));
  const visibleFields = fields.filter(
    (field) => !field.archived || values[field.id] !== undefined,
  );

  if (visibleTags.length === 0 && visibleFields.length === 0) return null;

  function commit(fieldId: string, value: string) {
    onValueChange(fieldId, value);
    onValueCommit?.(fieldId, value);
  }

  return (
    <section className="board-field board-card-metadata" aria-label="Теги и дополнительные поля">
      {visibleTags.length > 0 ? (
        <div className="board-card-metadata__group">
          <span className="board-card-metadata__label">Теги</span>
          <div className="board-card-metadata__tags">
            {visibleTags.map((tag) => {
              const selected = tagIds.includes(tag.id);
              return (
                <button
                  key={tag.id}
                  type="button"
                  className={`board-metadata-tag${selected ? " is-selected" : ""}`}
                  style={{ "--tag-color": tag.color } as CSSProperties}
                  aria-pressed={selected}
                  disabled={tag.archived && !selected}
                  onClick={() =>
                    onTagsChange(
                      selected ? tagIds.filter((id) => id !== tag.id) : [...tagIds, tag.id],
                    )
                  }
                >
                  {tag.name}{tag.archived ? " · архив" : ""}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {visibleFields.map((field) => {
        const value = values[field.id] ?? "";
        if (field.archived) {
          return (
            <div className="board-card-metadata__archived" key={field.id}>
              <span>{field.name} · архив</span>
              <span>{value || "Не задано"}</span>
            </div>
          );
        }

        if (field.type === "checkbox" || field.type === "select") {
          const options = field.type === "checkbox"
            ? [
                { value: "", label: "Не задано" },
                { value: "true", label: "Да" },
                { value: "false", label: "Нет" },
              ]
            : [
                { value: "", label: "Не задано" },
                ...field.options.map((option) => ({ value: option, label: option })),
              ];
          return (
            <label className="board-field" key={field.id}>
              <span>{field.name}</span>
              <Select
                aria-label={field.name}
                value={value}
                placeholder="Не задано"
                onChange={(next) => commit(field.id, next)}
                options={options}
              />
            </label>
          );
        }

        const inputType = field.type === "number" ? "number" : field.type === "date" ? "date" : "text";
        return (
          <label className="board-field" key={field.id}>
            <span>{field.name}</span>
            <input
              type={inputType}
              step={field.type === "number" ? "any" : undefined}
              className="input"
              value={value}
              onChange={(event) => onValueChange(field.id, event.target.value)}
              onBlur={(event) => onValueCommit?.(field.id, event.target.value)}
            />
          </label>
        );
      })}
    </section>
  );
}
