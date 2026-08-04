"use client";

import Link from "next/link";
import { Access, splitAccessInstructions } from "@/lib/kb";

type Props = {
  accesses: Access[];
  emptyHint?: string;
  /** When true, show link to parent resource (counterparty view). */
  showResource?: boolean;
  editable?: boolean;
  pendingDeleteId?: string | null;
  onReveal: (id: string) => Promise<void> | void;
  onHide: (id: string) => void;
  onEdit?: (access: Access) => void;
  onAskDelete?: (access: Access) => void;
  onConfirmDelete?: () => void;
  onCancelDelete?: () => void;
  onError?: (message: string) => void;
};

export function AccessCards({
  accesses,
  emptyHint = "Нет записей.",
  showResource = false,
  editable = false,
  pendingDeleteId = null,
  onReveal,
  onHide,
  onEdit,
  onAskDelete,
  onConfirmDelete,
  onCancelDelete,
  onError,
}: Props) {
  if (accesses.length === 0) {
    return emptyHint ? <p className="empty-hint">{emptyHint}</p> : null;
  }

  return (
    <ul className="kb-access-list">
      {accesses.map((a) => {
        const { human, tech } = splitAccessInstructions(a.instructions || "");
        const revealed = a.secret != null && a.secret !== "";
        return (
          <li key={a.id} className="kb-access">
            <div className="kb-access__top">
              <strong>{a.label}</strong>
              {a.url ? (
                <a href={a.url} target="_blank" rel="noreferrer">
                  кабинет
                </a>
              ) : null}
            </div>
            {showResource && a.resource_id ? (
              <p className="kb-access__line">
                Ресурс:{" "}
                <Link href={`/kb/resources/${a.resource_id}`}>
                  {a.resource_name || "открыть"}
                </Link>
              </p>
            ) : null}
            {a.login ? <p className="kb-access__line">Логин: {a.login}</p> : null}
            {human ? <p className="muted kb-access__hint">{human}</p> : null}
            {a.has_secret ? (
              <div className="kb-access__secret row">
                {revealed ? (
                  <code className="secret-code">{a.secret}</code>
                ) : (
                  <span className="muted">Пароль скрыт</span>
                )}
                {revealed ? (
                  <button className="btn" type="button" onClick={() => onHide(a.id)}>
                    Скрыть
                  </button>
                ) : (
                  <button
                    className="btn btn-primary"
                    type="button"
                    onClick={() =>
                      Promise.resolve(onReveal(a.id)).catch((e) =>
                        onError?.(e instanceof Error ? e.message : String(e))
                      )
                    }
                  >
                    Показать
                  </button>
                )}
              </div>
            ) : null}
            {tech ? (
              <details className="kb-tech">
                <summary>Для техспециалиста</summary>
                <div className="kb-tech__body">
                  <p className="muted kb-notes">{tech}</p>
                </div>
              </details>
            ) : null}
            {editable ? (
              <div className="kb-access__actions">
                {onEdit ? (
                  <button className="btn" type="button" onClick={() => onEdit(a)}>
                    Править
                  </button>
                ) : null}
                {onAskDelete ? (
                  <button className="btn btn-danger" type="button" onClick={() => onAskDelete(a)}>
                    Удалить
                  </button>
                ) : null}
              </div>
            ) : null}
            {pendingDeleteId === a.id ? (
              <div className="kb-confirm" role="group">
                <p className="kb-confirm__text">Удалить доступ «{a.label}»?</p>
                <button className="btn btn-danger-solid" type="button" onClick={() => onConfirmDelete?.()}>
                  Удалить
                </button>
                <button className="btn btn-ghost" type="button" onClick={() => onCancelDelete?.()}>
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
