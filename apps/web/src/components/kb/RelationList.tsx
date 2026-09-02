"use client";

import Link from "next/link";
import { KbIconButton } from "@/components/kb/KbIconButton";
import {
  linkTargetHref,
  linkTargetName,
  relationVerb,
  ResourceLink,
  roleLabel,
} from "@/lib/kb";

type Props = {
  links: ResourceLink[];
  subjectLabel?: string;
  emptyHint?: string;
  editable?: boolean;
  pendingDeleteId?: string | null;
  onAskDelete?: (id: string) => void;
  onConfirmDelete?: () => void;
  onCancelDelete?: () => void;
};

export function RelationList({
  links,
  subjectLabel = "Ресурс",
  emptyHint = "Нет связей.",
  editable,
  pendingDeleteId,
  onAskDelete,
  onConfirmDelete,
  onCancelDelete,
}: Props) {
  if (!links.length) {
    return <p className="empty-hint">{emptyHint}</p>;
  }

  return (
    <ul className="kb-plain-list kb-relation-list">
      {links.map((l) => {
        const target = linkTargetName(l);
        const href = linkTargetHref(l);
        return (
          <li key={l.id}>
            <span className="kb-plain-list__role">{roleLabel(l.role)}</span>
            <span className="kb-relation-list__sentence">
              {subjectLabel} {relationVerb(l.role)}{" "}
              {href ? <Link href={href}>{target}</Link> : <span>{target}</span>}
            </span>
            {editable && onAskDelete ? (
              <span className="kb-plain-list__actions">
                <KbIconButton
                  icon="unlink"
                  label="Убрать связь"
                  danger
                  onClick={() => onAskDelete(l.id)}
                />
              </span>
            ) : null}
            {pendingDeleteId === l.id ? (
              <div className="kb-confirm" role="group">
                <p className="kb-confirm__text">Убрать связь?</p>
                <button className="btn btn-danger-solid" type="button" onClick={onConfirmDelete}>
                  Убрать
                </button>
                <button className="btn btn-ghost" type="button" onClick={onCancelDelete}>
                  Отмена
                </button>
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
