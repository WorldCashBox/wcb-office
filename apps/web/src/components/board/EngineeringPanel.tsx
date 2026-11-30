"use client";

import { FormEvent, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { tasksFetch } from "@/lib/tasks/api";
import { useBoard } from "./BoardProvider";

type Job = {
  id: string;
  cardId: string;
  title: string;
  kind: string;
  kindLabel: string;
  clientInOffice: boolean;
  status: string;
  assigneeName: string;
  startsAt: string | null;
  endsAt: string | null;
  waitingComment: string;
  checklist: string[];
  kpi: number;
  recommendations: string;
};

type State = {
  canManage: boolean;
  mySkills: string[];
  fns: { ok: boolean; detail: string };
  jobs: Job[];
  prompts: Job[];
  stats: { name: string; active: number; waiting: number; done: number; kpi: number }[];
  checklists: { id: string; title: string; kind: string; clientInOffice: boolean | null; items: string[] }[];
};

const KINDS = [
  ["diagnostics", "Диагностика"],
  ["repair", "Ремонт"],
  ["registration", "Регистрация"],
  ["reregistration", "Перерегистрация"],
] as const;

const STATUS: Record<string, string> = { pool: "Пул", active: "В работе", waiting: "Ожидание", done: "Готово" };

function when(value: string | null) {
  if (!value) return "время назначит система";
  return new Date(value).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function EngineeringPanel() {
  const { board, selectedCardId } = useBoard();
  const [data, setData] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [kind, setKind] = useState<string>("repair");
  const [inOffice, setInOffice] = useState(false);
  const [amount, setAmount] = useState("");
  const [comment, setComment] = useState("");
  const [doneComment, setDoneComment] = useState("");
  const [recommendations, setRecommendations] = useState("");
  const [skillUser, setSkillUser] = useState("");
  const [skillSet, setSkillSet] = useState<string[]>(["repair"]);
  const [listTitle, setListTitle] = useState("");
  const [listItems, setListItems] = useState("");
  const [prompt, setPrompt] = useState<Job | null>(null);

  async function load() {
    const next = await api<State>("/api/v1/engineering/state");
    setData(next);
    setPrompt((current) => current ?? next.prompts[0] ?? null);
  }

  useEffect(() => {
    load().catch((e) => setError(e instanceof Error ? e.message : "Не удалось открыть инженерный отдел"));
    api<{ ok: boolean; detail: string }>("/api/v1/engineering/fns/refresh", { method: "POST" })
      .then(() => load())
      .catch(() => undefined);
  }, []);

  const card = board.columns.flatMap((column) => column.cards).find((item) => item.id === selectedCardId) ?? null;
  const job = data?.jobs.find((item) => item.cardId === card?.id) ?? null;

  async function run(path: string, body?: unknown) {
    setError("");
    const result = await api<{ cardId?: string; startsAt?: string | null; endsAt?: string | null }>(path, { method: "POST", body: body ? JSON.stringify(body) : undefined });
    if (result?.cardId && result.startsAt && result.endsAt) {
      await tasksFetch(`cards/${result.cardId}`, { method: "PATCH", body: JSON.stringify({ startsAt: result.startsAt, endsAt: result.endsAt }) });
    }
    await load();
  }

  async function createJob(e: FormEvent) {
    e.preventDefault();
    if (!card) return;
    await run("/api/v1/engineering/jobs", {
      card_id: card.id,
      title: card.title,
      kind,
      client_in_office: inOffice,
      amount: Number(amount) || 0,
    });
  }

  async function addChecklist(e: FormEvent) {
    e.preventDefault();
    setError("");
    await api("/api/v1/engineering/checklists", {
      method: "POST",
      body: JSON.stringify({
        title: listTitle,
        kind,
        client_in_office: inOffice,
        items: listItems.split("\n"),
      }),
    });
    setListTitle("");
    setListItems("");
    await load();
  }

  return (
    <section style={{ margin: "0 0 12px", padding: "12px 14px", border: "1px solid var(--line, #2a2a2a)", borderRadius: 12 }}>
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <strong>Инженерный отдел</strong>
        <span title={data?.fns.detail || ""}>
          ФНС <span style={{ color: data?.fns.ok ? "#3dd68c" : "#ff5d5d" }}>{data?.fns.ok ? "● работает" : "● не отвечает"}</span>
        </span>
        <span className="small" style={{ color: "var(--muted)" }}>Доска разработки не изменяется.</span>
      </div>
      {error && <p className="error">{error}</p>}
      {data && (
        <p className="small" style={{ margin: "8px 0" }}>
          {data.stats.map((row) => `${row.name}: в работе ${row.active}, ожидание ${row.waiting}, готово ${row.done}, KPI ${row.kpi} ₽`).join(" · ") || "Задач пока нет"}
        </p>
      )}
      {card && !job && (
        <form onSubmit={(e) => void createJob(e).catch((err) => setError(err instanceof Error ? err.message : String(err)))} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end" }}>
          <span>Карточка «{card.title}» попадает в общий пул</span>
          <label>Вид
            <select value={kind} onChange={(e) => setKind(e.target.value)}>{KINDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
          </label>
          <label><input type="checkbox" checked={inOffice} onChange={(e) => setInOffice(e.target.checked)} /> Клиент в офисе</label>
          <label>Сумма реализации <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" /></label>
          <button className="btn" type="submit">В пул</button>
        </form>
      )}
      {job && (
        <div style={{ display: "grid", gap: 8 }}>
          <div>{job.kindLabel} · {STATUS[job.status] || job.status} · {job.assigneeName || "без ответственного"} · {when(job.startsAt)}{job.endsAt ? ` — ${when(job.endsAt)}` : ""}</div>
          {job.checklist.length > 0 && <div>Чек-лист клиенту: {job.checklist.join("; ")}</div>}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {job.status === "pool" && <button className="btn" type="button" onClick={() => void run(`/api/v1/engineering/jobs/${job.id}/take`).catch((err) => setError(String(err.message || err)))}>Взять</button>}
            {job.status !== "done" && <button className="btn" type="button" onClick={() => void run(`/api/v1/engineering/jobs/${job.id}/schedule`, {}).catch((err) => setError(String(err.message || err)))}>Поставить время</button>}
            {job.status === "active" && <button className="btn" type="button" onClick={() => void run(`/api/v1/engineering/jobs/${job.id}/blocked`).catch((err) => setError(String(err.message || err)))}>Не могу выполнить</button>}
          </div>
          {job.status !== "done" && (
            <>
              <label>Ожидание данных от клиента
                <input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Чего ждёте и что запросили" />
              </label>
              <button className="btn" type="button" onClick={() => void run(`/api/v1/engineering/jobs/${job.id}/waiting`, { comment }).catch((err) => setError(String(err.message || err)))}>В ожидание</button>
              <button className="btn" type="button" onClick={() => void run(`/api/v1/engineering/jobs/${job.id}/more-time`, { reason: comment, minutes: 30 }).catch((err) => setError(String(err.message || err)))}>Нужно ещё 30 минут</button>
              <label>Что сделано
                <textarea value={doneComment} onChange={(e) => setDoneComment(e.target.value)} rows={2} />
              </label>
              <label>Рекомендации клиенту
                <textarea value={recommendations} onChange={(e) => setRecommendations(e.target.value)} rows={2} />
              </label>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn" type="button" onClick={() => void run(`/api/v1/engineering/jobs/${job.id}/done`, { comment: doneComment, recommendations, use_ai: false }).catch((err) => setError(String(err.message || err)))}>Готово</button>
                <button className="btn" type="button" onClick={() => void run(`/api/v1/engineering/jobs/${job.id}/done`, { comment: doneComment, recommendations, use_ai: true }).catch((err) => setError(String(err.message || err)))}>Готово, рекомендации напишет агент</button>
              </div>
            </>
          )}
          {job.status === "done" && <div>Рекомендации: {job.recommendations}. KPI {job.kpi} ₽</div>}
        </div>
      )}
      {data && data.jobs.some((item) => item.status === "pool") && (
        <ul>
          {data.jobs.filter((item) => item.status === "pool").map((item) => (
            <li key={item.id}>{item.title || item.kindLabel} · {item.kindLabel} <button className="btn" type="button" onClick={() => void run(`/api/v1/engineering/jobs/${item.id}/take`).catch((err) => setError(String(err.message || err)))}>Взять</button></li>
          ))}
        </ul>
      )}
      {data?.canManage && (
        <form onSubmit={(e) => {
          e.preventDefault();
          void api("/api/v1/engineering/skills", { method: "PUT", body: JSON.stringify({ user_id: skillUser, skills: skillSet }) })
            .then(() => load())
            .catch((err) => setError(err instanceof Error ? err.message : String(err)));
        }}>
          <strong>Навыки инженеров</strong>
          <div>
            <select value={skillUser} onChange={(e) => setSkillUser(e.target.value)} required>
              <option value="">Сотрудник</option>
              {board.users.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
            </select>
            {KINDS.map(([id, label]) => (
              <label key={id}>
                <input type="checkbox" checked={skillSet.includes(id)} onChange={(e) => setSkillSet((current) => e.target.checked ? [...current, id] : current.filter((item) => item !== id))} /> {label}
              </label>
            ))}
            <button className="btn" type="submit">Сохранить навыки</button>
          </div>
        </form>
      )}
      {data?.canManage && (
        <form onSubmit={(e) => void addChecklist(e).catch((err) => setError(String(err.message || err)))}>
          <strong>Конструктор чек-листов</strong>
          <div className="small">Привязка к виду работ и галочке «клиент в офисе». Новый чек-лист встаёт в задачу сам.</div>
          <input value={listTitle} onChange={(e) => setListTitle(e.target.value)} placeholder="Название" required />
          <textarea value={listItems} onChange={(e) => setListItems(e.target.value)} rows={3} placeholder="Пункт на каждой строке" />
          <button className="btn" type="submit">Сохранить чек-лист</button>
          <ul>{data.checklists.map((item) => <li key={item.id}>{item.title} · {item.kind} · {item.items.length} п.</li>)}</ul>
        </form>
      )}
      {prompt && (
        <div role="dialog" aria-modal="true" style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.45)", display: "grid", placeItems: "center", zIndex: 40 }}>
          <div style={{ background: "var(--panel, #161616)", padding: 16, borderRadius: 12, maxWidth: 420 }}>
            <strong>{prompt.title || prompt.kindLabel}</strong>
            <p>Прошло 4 часа. Вернуть задачу в работу?</p>
            <p className="small">{prompt.waitingComment}</p>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn" type="button" onClick={() => void run(`/api/v1/engineering/jobs/${prompt.id}/resume`, { yes: true }).then(() => setPrompt(null))}>Да</button>
              <button className="btn" type="button" onClick={() => void run(`/api/v1/engineering/jobs/${prompt.id}/resume`, { yes: false }).then(() => setPrompt(null))}>Нет</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
