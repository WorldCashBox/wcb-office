"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Shell } from "@/components/Shell";

type Comment = { id: string; author_name: string; message: string; page_url: string; module: string; selection: string; screenshot: string | null; status: string; created_at: string };
const statuses: Record<string, string> = { new: "Новый", reviewing: "На рассмотрении", done: "Закрыт" };

export default function FeedbackPage() {
  const [rows, setRows] = useState<Comment[]>([]);
  const [admin, setAdmin] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const [comments, user] = await Promise.all([api<Comment[]>("/api/v1/feedback"), api<{role: string}>("/api/v1/auth/me")]);
      setRows(comments); setAdmin(["admin", "integrator"].includes(user.role));
    } catch { setError("Не удалось загрузить комментарии. Попробуйте ещё раз."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function update(id: string, status: string) {
    setBusy(id); setError("");
    try {
      const row = await api<Comment>(`/api/v1/feedback/${id}`, { method: "PATCH", body: JSON.stringify({ status }) });
      setRows(previous => previous.map(item => item.id === id ? row : item));
    } catch { setError("Не удалось изменить статус. Попробуйте ещё раз."); }
    finally { setBusy(null); }
  }
  return <Shell title="Комментарии к офису">
    <div style={{ maxWidth: 900, margin: "0 auto", padding: 20 }}>
      <h1>{admin ? "Комментарии к офису" : "Мои комментарии"}</h1>
      <p>{admin ? "Последние 30 комментариев из всех модулей вашей организации." : "Здесь ваши последние 30 комментариев и их статусы."}</p>
      <button className="btn" onClick={load} disabled={loading}>Обновить</button>
      {error && <p role="alert">{error}</p>}
      {loading ? <p role="status">Загружаем комментарии…</p> : !error && !rows.length ? <p>Комментариев пока нет. Чтобы оставить комментарий к странице, нажмите «Оставить комментарий» внизу меню.</p> : null}
      {rows.map(row => <article key={row.id} style={{ borderBottom: "1px solid var(--border)", padding: "24px 0" }}>
        <div>{row.author_name} / {row.module} / {new Date(row.created_at).toLocaleString("ru-RU")}</div>
        <a href={row.page_url} target="_blank" rel="noreferrer">{row.page_url}</a>
        <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{row.message}</p>
        {row.selection && <blockquote style={{ whiteSpace: "pre-wrap" }}>{row.selection}</blockquote>}
        {row.screenshot && <a href={row.screenshot} download="feedback.png"><img src={row.screenshot} alt="Скриншот с пометками автора" style={{ maxWidth: "100%", maxHeight: 420, objectFit: "contain" }} /></a>}
        <div>{admin ? <label>Статус <select value={row.status} disabled={busy === row.id} onChange={event => update(row.id, event.target.value)}>{Object.entries(statuses).map(([value, title]) => <option key={value} value={value}>{title}</option>)}</select></label> : statuses[row.status]}</div>
      </article>)}
    </div>
  </Shell>;
}
