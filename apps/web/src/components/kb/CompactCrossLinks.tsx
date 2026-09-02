"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { KbIconButton } from "@/components/kb/KbIconButton";

export type CrossLinkItem = {
  id: string;
  label: string;
  href: string;
};

type Props = {
  linked: CrossLinkItem[];
  catalog: CrossLinkItem[];
  editable?: boolean;
  saving?: boolean;
  emptyHint?: string;
  addLabel?: string;
  searchPlaceholder?: string;
  onChange: (nextIds: string[]) => void;
};

export function CompactCrossLinks({
  linked,
  catalog,
  editable,
  saving,
  emptyHint = "Не связано.",
  addLabel = "Связать",
  searchPlaceholder = "Найти…",
  onChange,
}: Props) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");

  const linkedIds = useMemo(() => new Set(linked.map((l) => l.id)), [linked]);

  const candidates = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return catalog
      .filter((c) => !linkedIds.has(c.id))
      .filter((c) => !needle || c.label.toLowerCase().includes(needle))
      .slice()
      .sort((a, b) => a.label.localeCompare(b.label, "ru"));
  }, [catalog, linkedIds, q]);

  function add(id: string) {
    onChange([...linked.map((l) => l.id), id]);
    setQ("");
    setOpen(false);
  }

  function remove(id: string) {
    onChange(linked.map((l) => l.id).filter((x) => x !== id));
  }

  return (
    <div className="kb-cross-links">
      {linked.length === 0 ? (
        <p className="empty-hint">{emptyHint}</p>
      ) : (
        <ul className="kb-cross-links__list">
          {linked.map((l) => (
            <li key={l.id} className="kb-cross-links__row">
              <Link href={l.href} className="kb-cross-links__name">
                {l.label}
              </Link>
              {editable ? (
                <KbIconButton
                  icon="unlink"
                  label="Отвязать"
                  danger
                  disabled={saving}
                  onClick={() => remove(l.id)}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {editable ? (
        <div className="kb-cross-links__add">
          {!open ? (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={saving || catalog.every((c) => linkedIds.has(c.id))}
              onClick={() => setOpen(true)}
            >
              {addLabel}
            </button>
          ) : (
            <div className="kb-cross-links__picker">
              <label className="field">
                {addLabel}
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={searchPlaceholder}
                  autoFocus
                  disabled={saving}
                />
              </label>
              {candidates.length === 0 ? (
                <p className="empty-hint">Ничего не найдено.</p>
              ) : (
                <ul className="kb-cross-links__hits">
                  {candidates.slice(0, 24).map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        className="kb-cross-links__hit"
                        disabled={saving}
                        onClick={() => add(c.id)}
                      >
                        {c.label}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setOpen(false);
                  setQ("");
                }}
              >
                Отмена
              </button>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
