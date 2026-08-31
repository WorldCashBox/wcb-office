"use client";

import { useState, useRef, useEffect } from "react";
import { useBoard } from "./BoardProvider";

export function AddColumn() {
  const { addColumn } = useBoard();
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (adding) inputRef.current?.focus();
  }, [adding]);

  async function submit() {
    const t = title.trim();
    if (!t) {
      setAdding(false);
      setTitle("");
      return;
    }
    setBusy(true);
    try {
      await addColumn(t);
      setTitle("");
      inputRef.current?.focus();
    } catch {
      setAdding(false);
    } finally {
      setBusy(false);
    }
  }

  if (!adding) {
    return (
      <div className="board-column board-column--add">
        <button type="button" className="board-add-column" onClick={() => setAdding(true)}>
          + Добавить колонку
        </button>
      </div>
    );
  }

  return (
    <div className="board-column board-column--add">
      <div className="board-inline-form board-inline-form--column">
        <input
          ref={inputRef}
          className="input"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void submit();
            if (e.key === "Escape") {
              setAdding(false);
              setTitle("");
            }
          }}
          placeholder="Название колонки…"
          disabled={busy}
        />
        <div className="board-inline-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void submit()}
            disabled={busy || !title.trim()}
          >
            Создать
          </button>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => {
              setAdding(false);
              setTitle("");
            }}
          >
            Отмена
          </button>
        </div>
      </div>
    </div>
  );
}
