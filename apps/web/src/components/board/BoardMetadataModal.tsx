"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Select } from "@/components/Select";
import type { CustomFieldType } from "@/lib/tasks/types";
import { useBoard } from "./BoardProvider";

const FIELD_TYPES: { value: CustomFieldType; label: string }[] = [
  { value: "text", label: "Текст" },
  { value: "number", label: "Число" },
  { value: "date", label: "Дата" },
  { value: "checkbox", label: "Да / нет" },
  { value: "select", label: "Список" },
];

export function BoardMetadataModal({ onClose }: { onClose: () => void }) {
  const { board, createTag, updateTag, createCustomField, updateCustomField } = useBoard();
  const panelRef = useRef<HTMLDivElement>(null);
  const [tagName, setTagName] = useState("");
  const [fieldName, setFieldName] = useState("");
  const [fieldType, setFieldType] = useState<CustomFieldType>("text");
  const [fieldOptions, setFieldOptions] = useState("");
  const [saving, setSaving] = useState(false);
  const parsedFieldOptions = [...new Set(fieldOptions.split(",").map((value) => value.trim()).filter(Boolean))];
  const hasReservedFieldOption = parsedFieldOptions.some((option) => option.toLocaleLowerCase() === "__empty__");

  useEffect(() => {
    const panel = panelRef.current;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const bodyOverflow = document.body.style.overflow;
    const focusableSelector = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

    document.body.style.overflow = "hidden";
    const focusable = () => Array.from(panel?.querySelectorAll<HTMLElement>(focusableSelector) ?? []);
    const initialFocus = panel?.querySelector<HTMLElement>("[data-modal-initial-focus]") ?? focusable()[0];
    initialFocus?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;

      const items = focusable();
      if (items.length === 0) {
        event.preventDefault();
        panel?.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || !panel?.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !panel?.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = bodyOverflow;
      previousFocus?.focus();
    };
  }, [onClose]);

  async function onAddTag(event: FormEvent) {
    event.preventDefault();
    const name = tagName.trim();
    if (!name || saving) return;
    setSaving(true);
    const created = await createTag(name);
    if (created) setTagName("");
    setSaving(false);
  }

  async function onAddField(event: FormEvent) {
    event.preventDefault();
    const name = fieldName.trim();
    if (!name || saving) return;
    const options = fieldType === "select" ? parsedFieldOptions : undefined;
    setSaving(true);
    const created = await createCustomField({ name, type: fieldType, options });
    if (created) {
      setFieldName("");
      setFieldOptions("");
    }
    setSaving(false);
  }

  return (
    <div className="board-modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="board-modal board-metadata-modal"
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="board-metadata-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="board-modal__head">
          <div className="board-modal__head-main">
            <p className="board-modal__column">Настройки доски</p>
            <h2 id="board-metadata-title" className="board-modal__heading">Теги и поля</h2>
          </div>
          <button type="button" className="board-modal__close" onClick={onClose} aria-label="Закрыть">
            ×
          </button>
        </header>

        <div className="board-modal__body board-modal__details board-metadata-modal__body">
          <section className="board-metadata-admin-section" aria-labelledby="board-tags-heading">
            <div>
              <h3 id="board-tags-heading">Теги</h3>
              <p>Общие метки для карточек на этой доске.</p>
            </div>
            <form className="board-metadata-admin-form" onSubmit={(event) => void onAddTag(event)}>
              <input
                className="input"
                data-modal-initial-focus
                value={tagName}
                onChange={(event) => setTagName(event.target.value)}
                maxLength={60}
                placeholder="Например, срочно"
                aria-label="Название тега"
              />
              <button type="submit" className="btn btn-primary" disabled={!tagName.trim() || saving}>
                Добавить тег
              </button>
            </form>
            {board.tags.length ? (
              <ul className="board-metadata-admin-list">
                {board.tags.map((tag) => (
                  <li key={tag.id}>
                    <input
                      className="input"
                      defaultValue={tag.name}
                      aria-label={`Название тега ${tag.name}`}
                      maxLength={60}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") event.currentTarget.blur();
                      }}
                      onBlur={async (event) => {
                        const input = event.currentTarget;
                        const name = input.value.trim();
                        if (!name || name === tag.name) {
                          input.value = tag.name;
                          return;
                        }
                        if (!(await updateTag(tag.id, { name }))) input.value = tag.name;
                      }}
                    />
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => void updateTag(tag.id, { archived: !tag.archived })}
                    >
                      {tag.archived ? "Вернуть" : "В архив"}
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="board-metadata-empty">Пока нет тегов.</p>}
          </section>

          <section className="board-metadata-admin-section" aria-labelledby="board-fields-heading">
            <div>
              <h3 id="board-fields-heading">Произвольные поля</h3>
              <p>Добавляйте значения, по которым можно отбирать карточки.</p>
            </div>
            <form className="board-metadata-admin-form board-metadata-admin-form--field" onSubmit={(event) => void onAddField(event)}>
              <input
                className="input"
                value={fieldName}
                onChange={(event) => setFieldName(event.target.value)}
                maxLength={60}
                placeholder="Название поля"
                aria-label="Название нового поля"
              />
              <Select
                aria-label="Тип поля"
                value={fieldType}
                onChange={(value) => setFieldType(value as CustomFieldType)}
                options={FIELD_TYPES}
              />
              {fieldType === "select" ? (
                <input
                  className="input"
                  value={fieldOptions}
                  onChange={(event) => setFieldOptions(event.target.value)}
                  placeholder="Варианты через запятую (минимум 2)"
                  aria-label="Варианты списка"
                />
              ) : null}
              {fieldType === "select" ? (
                <p className="muted">
                  Нужно не менее двух вариантов. Значение «__empty__» зарезервировано.
                </p>
              ) : null}
              <button
                type="submit"
                className="btn btn-primary"
                disabled={
                  !fieldName.trim() || saving ||
                  (fieldType === "select" && (parsedFieldOptions.length < 2 || hasReservedFieldOption))
                }
              >
                Добавить поле
              </button>
            </form>
            {board.customFields.length ? (
              <ul className="board-metadata-admin-list">
                {board.customFields.map((field) => (
                  <li key={field.id}>
                    <div className="board-metadata-admin-list__field">
                      <input
                        className="input"
                        defaultValue={field.name}
                        aria-label={`Название поля ${field.name}`}
                        maxLength={60}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") event.currentTarget.blur();
                        }}
                        onBlur={async (event) => {
                          const input = event.currentTarget;
                          const name = input.value.trim();
                          if (!name || name === field.name) {
                            input.value = field.name;
                            return;
                          }
                          if (!(await updateCustomField(field.id, { name }))) input.value = field.name;
                        }}
                      />
                      <span>{FIELD_TYPES.find((type) => type.value === field.type)?.label ?? field.type}</span>
                    </div>
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => void updateCustomField(field.id, { archived: !field.archived })}
                    >
                      {field.archived ? "Вернуть" : "В архив"}
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="board-metadata-empty">Пока нет дополнительных полей.</p>}
          </section>
        </div>
        <footer className="board-modal__foot">
          <button type="button" className="btn-ghost" onClick={onClose}>Готово</button>
        </footer>
      </div>
    </div>
  );
}
