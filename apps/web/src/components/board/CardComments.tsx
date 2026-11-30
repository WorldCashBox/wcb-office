"use client";

import { useCallback, useEffect, useState } from "react";
import type { CommentData } from "@/lib/tasks/types";
import { tasksFetch } from "@/lib/tasks/api";
import { formatRelativeTime, initials } from "@/lib/tasks/utils";
import { useBoard } from "./BoardProvider";

const commentsCache = new Map<string, CommentData[]>();

export function CardComments({
  cardId,
  onCommentAdded,
  readOnly = false,
}: {
  cardId: string;
  onCommentAdded?: () => void;
  readOnly?: boolean;
}) {
  const { board } = useBoard();
  const [comments, setComments] = useState<CommentData[]>([]);
  const [body, setBody] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState(false);

  const load = useCallback(async () => {
    const cached = commentsCache.get(cardId);
    if (cached) setComments(cached);
    setLoading(true);
    try {
      const res = await tasksFetch(`cards/${cardId}/comments`);
      if (res.ok) {
        const data = (await res.json()) as CommentData[];
        commentsCache.set(cardId, data);
        setComments(data);
      }
    } catch {
      // Keep the cached comments available during a temporary network failure.
    } finally {
      setLoading(false);
    }
  }, [cardId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit() {
    const trimmed = body.trim();
    if (!trimmed || sending || loading) return;
    setSending(true);
    setSendError(false);
    try {
      const res = await tasksFetch(`cards/${cardId}/comments`, {
        method: "POST",
        body: JSON.stringify({ body: trimmed }),
      });
      if (!res.ok) throw new Error("Comment request failed");
      const created = (await res.json()) as CommentData;
      setComments((prev) => {
        const next = [...prev, created];
        commentsCache.set(cardId, next);
        return next;
      });
      setBody("");
      onCommentAdded?.();
    } catch {
      setSendError(true);
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="board-comments">
      {!readOnly && <div className="board-comments__compose">
        <textarea
          className="input"
          rows={2}
          aria-label="Комментарий"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Написать комментарий…"
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void submit();
            }
          }}
        />
        <button
          type="button"
          className="btn btn-primary"
          disabled={sending || loading || !body.trim()}
          onClick={() => void submit()}
        >
          Отправить
        </button>
      </div>}
      {sendError ? <p className="error" role="alert">Не удалось отправить комментарий</p> : null}
      {loading && comments.length === 0 ? (
        <p className="muted">Загрузка…</p>
      ) : comments.length === 0 ? (
        <p className="muted">Пока нет комментариев</p>
      ) : (
        <ul className="board-comments__list">
          {comments.map((c) => {
            const color =
              board.users.find((u) => u.id === c.authorId)?.avatarColor ??
              board.users.find((u) => u.name === c.authorName)?.avatarColor ??
              "var(--btn-primary-bg)";
            return (
              <li key={c.id} className="board-comments__item">
                <span className="board-avatar" style={{ background: color }}>
                  {initials(c.authorName)}
                </span>
                <div>
                  <div className="board-comments__meta">
                    <strong>{c.authorName}</strong>
                    <span className="muted">{formatRelativeTime(c.createdAt)}</span>
                  </div>
                  <p className="board-comments__body">{c.body}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
