"use client";

import { useCallback, useEffect, useState } from "react";
import type { CommentData } from "@/lib/kanban/types";
import { kanbanFetch } from "@/lib/kanban/api";
import { formatRelativeTime, initials } from "@/lib/kanban/utils";
import { useBoard } from "./BoardProvider";

const commentsCache = new Map<string, CommentData[]>();

export function CardComments({
  cardId,
  onCommentAdded,
}: {
  cardId: string;
  onCommentAdded?: () => void;
}) {
  const { board } = useBoard();
  const [comments, setComments] = useState<CommentData[]>([]);
  const [body, setBody] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    const cached = commentsCache.get(cardId);
    if (cached) {
      setComments(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    try {
      const res = await kanbanFetch(`cards/${cardId}/comments`);
      if (res.ok) {
        const data = (await res.json()) as CommentData[];
        commentsCache.set(cardId, data);
        setComments(data);
      }
    } finally {
      setLoading(false);
    }
  }, [cardId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit() {
    const trimmed = body.trim();
    if (!trimmed || sending) return;
    setSending(true);
    try {
      const res = await kanbanFetch(`cards/${cardId}/comments`, {
        method: "POST",
        body: JSON.stringify({ body: trimmed }),
      });
      if (res.ok) {
        const created = (await res.json()) as CommentData;
        setComments((prev) => {
          const next = [...prev, created];
          commentsCache.set(cardId, next);
          return next;
        });
        setBody("");
        onCommentAdded?.();
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="board-comments">
      <h3 className="board-modal__section-title">Комментарии</h3>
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
      <div className="board-comments__compose">
        <textarea
          className="input"
          rows={3}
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
          disabled={sending || !body.trim()}
          onClick={() => void submit()}
        >
          Отправить
        </button>
      </div>
    </section>
  );
}
