"use client";

import Link from "next/link";
import { isValidElement, ReactNode } from "react";

export type PassportField = {
  label: string;
  value?: ReactNode;
};

type Props = {
  entity: "project" | "resource" | "counterparty";
  title: string;
  chip: string;
  meta?: ReactNode;
  actions?: ReactNode;
  summary?: string;
  purpose?: string;
  livesAt?: ReactNode;
  dependsOn?: ReactNode;
  dependedBy?: ReactNode;
  notes?: string;
  footer?: ReactNode;
};

function isEmptyPassportValue(value: ReactNode): boolean {
  if (value == null) return true;
  if (typeof value === "string") {
    const t = value.trim();
    return !t || t === "—" || t === "-";
  }
  if (typeof value === "number" || typeof value === "boolean") return false;
  if (Array.isArray(value)) return value.length === 0 || value.every(isEmptyPassportValue);
  if (isValidElement(value)) {
    const props = value.props as { items?: unknown[]; children?: ReactNode };
    if (Array.isArray(props.items) && props.items.length === 0) return true;
    if (props.children != null && isEmptyPassportValue(props.children)) return true;
  }
  return false;
}

export function PassportHead({
  entity,
  title,
  chip,
  meta,
  actions,
  summary,
  purpose,
  livesAt,
  dependsOn,
  dependedBy,
  notes,
  footer,
}: Props) {
  const rows: PassportField[] = [
    { label: "Что", value: summary?.trim() || null },
    { label: "Зачем", value: purpose?.trim() || null },
    { label: "Где живёт", value: livesAt },
    { label: "Зависит от", value: dependsOn },
    { label: "Зависят от меня", value: dependedBy },
  ].filter((r) => !isEmptyPassportValue(r.value));

  return (
    <header className={`kb-detail-head kb-detail-head--${entity} kb-passport`}>
      <div className="kb-detail-head__top">
        <h1 className="page-title">{title}</h1>
        {actions ? <div className="kb-detail-actions">{actions}</div> : null}
      </div>
      <p className="kb-detail-meta">
        <span className={`kb-entity-chip kb-entity-chip--${entity}`}>{chip}</span>
        {meta}
      </p>
      {rows.length > 0 ? (
        <dl className="kb-passport__grid">
          {rows.map((row) => (
            <div key={row.label} className="kb-passport__row">
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {notes ? <p className="muted kb-notes kb-mt">{notes}</p> : null}
      {footer}
    </header>
  );
}

export function PassportLinkList({
  items,
}: {
  items: Array<{ key: string; href?: string | null; text: string }>;
}) {
  if (!items.length) return null;
  return (
    <ul className="kb-passport__list">
      {items.map((item) => (
        <li key={item.key}>
          {item.href ? <Link href={item.href}>{item.text}</Link> : <span>{item.text}</span>}
        </li>
      ))}
    </ul>
  );
}
