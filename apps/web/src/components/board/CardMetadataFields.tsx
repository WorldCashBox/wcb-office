"use client";

import { useMemo, useState, type CSSProperties } from "react";
import { Select } from "@/components/Select";
import type { CustomFieldData, CustomFieldType, TagData } from "@/lib/tasks/types";
import { useBoard } from "./BoardProvider";

type Props = {
  tags: TagData[];
  fields: CustomFieldData[];
  tagIds: string[];
  values: Record<string, string>;
  onTagsChange: (ids: string[]) => void;
  onValueChange: (fieldId: string, value: string) => void;
  onValueCommit?: (fieldId: string, value: string) => void;
};

const FIELD_TYPES: { value: CustomFieldType; label: string }[] = [
  { value: "text", label: "Текст" },
  { value: "number", label: "Число" },
  { value: "date", label: "Дата" },
  { value: "checkbox", label: "Да / нет" },
  { value: "select", label: "Список" },
];

/** Name that turns into an input on pencil click; Enter or blur saves. */
function RenameRow({
  name,
  onPick,
  onRename,
  hint,
}: {
  name: string;
  onPick: () => void;
  onRename: (next: string) => Promise<boolean>;
  hint?: string;
}) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <li className="board-metadata-pick__row">
        <input
          className="input"
          autoFocus
          defaultValue={name}
          maxLength={60}
          aria-label={`Новое название «${name}»`}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
            if (event.key === "Escape") {
              event.currentTarget.value = name;
              event.currentTarget.blur();
            }
          }}
          onBlur={async (event) => {
            const next = event.currentTarget.value.trim();
            setEditing(false);
            if (next && next !== name) await onRename(next);
          }}
        />
      </li>
    );
  }
  return (
    <li className="board-metadata-pick__row">
      <button type="button" className="board-metadata-pick__name" onClick={onPick}>
        {name}
        {hint ? <span className="board-metadata-pick__hint">{hint}</span> : null}
      </button>
      <button
        type="button"
        className="board-icon-btn"
        aria-label={`Переименовать «${name}»`}
        title="Переименовать"
        onClick={() => setEditing(true)}
      >
        ✎
      </button>
    </li>
  );
}

export function CardMetadataFields({
  tags,
  fields,
  tagIds,
  values,
  onTagsChange,
  onValueChange,
  onValueCommit,
}: Props) {
  const {
    board,
    createTag,
    updateTag,
    createCustomField,
    updateCustomField,
    discardUnusedTag,
    discardUnusedCustomField,
  } = useBoard();

  const [tagQuery, setTagQuery] = useState("");
  const [tagFocused, setTagFocused] = useState(false);
  const [extraFieldIds, setExtraFieldIds] = useState<string[]>([]);
  const [fieldPanelOpen, setFieldPanelOpen] = useState(false);
  const [newFieldName, setNewFieldName] = useState("");
  const [newFieldType, setNewFieldType] = useState<CustomFieldType>("text");
  const [newFieldOptions, setNewFieldOptions] = useState("");
  const [busy, setBusy] = useState(false);

  const allCards = useMemo(() => board.columns.flatMap((c) => c.cards), [board.columns]);
  const tagInUse = (id: string) => allCards.some((card) => card.tags.some((t) => t.id === id));
  const fieldInUse = (id: string) =>
    allCards.some((card) => (card.customFieldValues?.[id] ?? "") !== "");

  const attachedTags = tags.filter((tag) => tagIds.includes(tag.id));
  const query = tagQuery.trim();
  const queryLower = query.toLocaleLowerCase();
  const exactTag = tags.find((tag) => tag.name.toLocaleLowerCase() === queryLower);
  const suggestions = tags.filter(
    (tag) => !tagIds.includes(tag.id) && (!queryLower || tag.name.toLocaleLowerCase().includes(queryLower)),
  );

  const shownFields = fields.filter(
    (field) => (values[field.id] ?? "") !== "" || extraFieldIds.includes(field.id),
  );
  const freeFields = fields.filter((field) => !shownFields.some((f) => f.id === field.id));

  const parsedOptions = [
    ...new Set(newFieldOptions.split(",").map((value) => value.trim()).filter(Boolean)),
  ];
  const canCreateField =
    newFieldName.trim().length > 0 &&
    !busy &&
    (newFieldType !== "select" ||
      (parsedOptions.length >= 2 && !parsedOptions.some((o) => o.toLocaleLowerCase() === "__empty__")));

  function attachTag(tag: TagData) {
    if (!tagIds.includes(tag.id)) onTagsChange([...tagIds, tag.id]);
    setTagQuery("");
  }

  async function addTagFromQuery() {
    if (!query || busy) return;
    if (exactTag) {
      attachTag(exactTag);
      return;
    }
    setBusy(true);
    const created = await createTag(query);
    setBusy(false);
    if (created) attachTag(created);
  }

  function removeTag(tag: TagData) {
    const unused = !tagInUse(tag.id);
    onTagsChange(tagIds.filter((id) => id !== tag.id));
    // Not on any saved card (e.g. just made in the "new task" form): drop it now.
    if (unused) void discardUnusedTag(tag.id);
  }

  function showField(field: CustomFieldData) {
    setExtraFieldIds((prev) => (prev.includes(field.id) ? prev : [...prev, field.id]));
  }

  function removeField(field: CustomFieldData) {
    const hadValue = (values[field.id] ?? "") !== "";
    setExtraFieldIds((prev) => prev.filter((id) => id !== field.id));
    onValueChange(field.id, "");
    if (hadValue) onValueCommit?.(field.id, "");
    if (!fieldInUse(field.id)) void discardUnusedCustomField(field.id);
  }

  async function addField() {
    if (!canCreateField) return;
    const name = newFieldName.trim();
    const existing = fields.find((f) => f.name.toLocaleLowerCase() === name.toLocaleLowerCase());
    if (existing) {
      showField(existing);
    } else {
      setBusy(true);
      const created = await createCustomField({
        name,
        type: newFieldType,
        options: newFieldType === "select" ? parsedOptions : undefined,
      });
      setBusy(false);
      if (!created) return;
      showField(created);
    }
    setNewFieldName("");
    setNewFieldOptions("");
    setNewFieldType("text");
    setFieldPanelOpen(false);
  }

  function commit(fieldId: string, value: string) {
    onValueChange(fieldId, value);
    onValueCommit?.(fieldId, value);
  }

  return (
    <section className="board-card-metadata" aria-label="Теги и дополнительные поля">
      <span className="board-card-metadata__label">Теги</span>
      <div className="board-card-metadata__tags">
          {attachedTags.map((tag) => (
            <span
              key={tag.id}
              className="board-metadata-tag is-selected"
              style={{ "--tag-color": tag.color } as CSSProperties}
            >
              {tag.name}
              <button
                type="button"
                className="board-metadata-tag__x"
                aria-label={`Убрать тег «${tag.name}»`}
                onClick={() => removeTag(tag)}
              >
                ×
              </button>
            </span>
          ))}
          <input
            className="input board-metadata-tag-input"
            value={tagQuery}
            maxLength={60}
            placeholder="+ тег"
            aria-label="Добавить тег"
            onChange={(event) => setTagQuery(event.target.value)}
            onFocus={() => setTagFocused(true)}
            onBlur={() => window.setTimeout(() => setTagFocused(false), 150)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void addTagFromQuery();
              }
              if (event.key === "Escape") setTagQuery("");
            }}
          />
      </div>
      {tagFocused && (suggestions.length > 0 || (query && !exactTag)) ? (
          <ul className="board-metadata-pick board-card-metadata__span" role="listbox" aria-label="Теги доски">
            {query && !exactTag ? (
              <li className="board-metadata-pick__row">
                <button
                  type="button"
                  className="board-metadata-pick__name"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => void addTagFromQuery()}
                >
                  Создать тег «{query}»
                </button>
              </li>
            ) : null}
            {suggestions.map((tag) => (
              <RenameRow
                key={tag.id}
                name={tag.name}
                onPick={() => attachTag(tag)}
                onRename={(next) => updateTag(tag.id, { name: next })}
              />
            ))}
          </ul>
        ) : null}

      {shownFields.map((field) => {
        const value = values[field.id] ?? "";
        const remove = (
          <button
            type="button"
            className="board-icon-btn"
            aria-label={`Убрать поле «${field.name}»`}
            title="Убрать поле"
            onClick={() => removeField(field)}
          >
            ×
          </button>
        );

        if (field.type === "checkbox" || field.type === "select") {
          const options =
            field.type === "checkbox"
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
            <div className="board-card-metadata__field" key={field.id}>
              <span className="board-card-metadata__label">{field.name}</span>
              <div className="board-card-metadata__control">
                <Select
                  aria-label={field.name}
                  value={value}
                  placeholder="Не задано"
                  onChange={(next) => commit(field.id, next)}
                  options={options}
                />
                {remove}
              </div>
            </div>
          );
        }

        const inputType = field.type === "number" ? "number" : field.type === "date" ? "date" : "text";
        return (
          <div className="board-card-metadata__field" key={field.id}>
            <span className="board-card-metadata__label">{field.name}</span>
            <div className="board-card-metadata__control">
              <input
                type={inputType}
                step={field.type === "number" ? "any" : undefined}
                className="input"
                value={value}
                aria-label={field.name}
                onChange={(event) => onValueChange(field.id, event.target.value)}
                onBlur={(event) => onValueCommit?.(field.id, event.target.value)}
              />
              {remove}
            </div>
          </div>
        );
      })}

      <span className="board-card-metadata__label">{shownFields.length === 0 ? "Поля" : ""}</span>
      <button
        type="button"
        className="board-card-metadata__add"
        aria-expanded={fieldPanelOpen}
        onClick={() => setFieldPanelOpen((open) => !open)}
      >
        + Поле
      </button>
      {fieldPanelOpen ? (
          <div className="board-metadata-pick board-metadata-pick--panel board-card-metadata__span">
            {freeFields.length > 0 ? (
              <ul aria-label="Поля доски" className="board-metadata-pick__list">
                {freeFields.map((field) => (
                  <RenameRow
                    key={field.id}
                    name={field.name}
                    hint={FIELD_TYPES.find((type) => type.value === field.type)?.label}
                    onPick={() => {
                      showField(field);
                      setFieldPanelOpen(false);
                    }}
                    onRename={(next) => updateCustomField(field.id, { name: next })}
                  />
                ))}
              </ul>
            ) : null}
            <form
              className="board-metadata-pick__new"
              onSubmit={(event) => {
                event.preventDefault();
                void addField();
              }}
            >
              <span className="board-card-metadata__label">Новое поле</span>
              <input
                className="input"
                value={newFieldName}
                maxLength={60}
                placeholder="Название поля"
                aria-label="Название нового поля"
                onChange={(event) => setNewFieldName(event.target.value)}
              />
              <Select
                aria-label="Тип поля"
                value={newFieldType}
                onChange={(next) => setNewFieldType(next as CustomFieldType)}
                options={FIELD_TYPES}
              />
              {newFieldType === "select" ? (
                <input
                  className="input"
                  value={newFieldOptions}
                  placeholder="Варианты через запятую (минимум 2)"
                  aria-label="Варианты списка"
                  onChange={(event) => setNewFieldOptions(event.target.value)}
                />
              ) : null}
              <button type="submit" className="btn btn-primary" disabled={!canCreateField}>
                Создать поле
              </button>
            </form>
          </div>
      ) : null}
    </section>
  );
}
