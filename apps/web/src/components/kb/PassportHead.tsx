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
  /** Quiet meta facts joined with middots (replaces colored chip cluster). */
  metaLine?: string;
  meta?: ReactNode;
  actions?: ReactNode;
  summary?: string;
  purpose?: string;
  manager?: string;
  executor?: string;
  repoUrl?: string;
  chatUrl?: string;
  livesAt?: ReactNode;
  dependsOn?: ReactNode;
  dependedBy?: ReactNode;
  notes?: string;
  footer?: ReactNode;
  /** @deprecated use metaLine */
  chip?: string;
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
  metaLine,
  chip,
  meta,
  actions,
  summary,
  purpose,
  manager,
  executor,
  repoUrl,
  chatUrl,
  livesAt,
  dependsOn,
  dependedBy,
  notes,
  footer,
}: Props) {
  const lead = summary?.trim() || "";
  const why = purpose?.trim() || "";
  const quietMeta = (metaLine || chip || "").trim();

  const rows: PassportField[] = [
    { label: "Менеджер", value: manager?.trim() || null },
    { label: "Исполнитель", value: executor?.trim() || null },
    {
      label: "Git",
      value: repoUrl?.trim() ? (
        <a href={repoUrl.trim()} target="_blank" rel="noreferrer">
          {repoUrl.trim()}
        </a>
      ) : null,
    },
    {
      label: "Чат",
      value: chatUrl?.trim() ? (
        chatUrl.trim().startsWith("http") ? (
          <a href={chatUrl.trim()} target="_blank" rel="noreferrer">
            {chatUrl.trim()}
          </a>
        ) : (
          chatUrl.trim()
        )
      ) : null,
    },
    { label: "Где живёт", value: livesAt },
    { label: "Зависит от", value: dependsOn },
    { label: "Зависят от меня", value: dependedBy },
  ].filter((r) => !isEmptyPassportValue(r.value));

  return (
    <header className={`kb-entity-head kb-entity-head--${entity}`}>
      <div className="kb-entity-head__title-row">
        <h1 className="kb-entity-head__title">{title}</h1>
        {actions ? <div className="kb-entity-head__actions">{actions}</div> : null}
      </div>

      {lead ? <p className="kb-entity-head__lead">{lead}</p> : null}
      {why ? <p className="kb-entity-head__why">{why}</p> : null}

      {quietMeta || meta ? (
        <p className="kb-entity-head__meta">
          {quietMeta ? <span>{quietMeta}</span> : null}
          {quietMeta && meta ? (
            <span className="kb-entity-head__dot" aria-hidden="true">
              ·
            </span>
          ) : null}
          {meta}
        </p>
      ) : null}

      {rows.length > 0 ? (
        <details className="kb-entity-head__facts">
          <summary>Подробнее</summary>
          <dl className="kb-entity-head__grid">
            {rows.map((row) => (
              <div key={row.label} className="kb-entity-head__row">
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
        </details>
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
