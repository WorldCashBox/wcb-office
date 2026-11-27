"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/desk/api";
import { useDeskAdmin } from "@/lib/desk/useDeskAdmin";

type Agent = {
  id: string;
  name: string;
  role_title: string;
  department?: string;
  audience?: string;
  goal: string;
  tone: string;
  system_prompt: string;
  is_active: boolean;
  pipeline_id: string | null;
};

type Pipeline = { id: string; name: string };
type Channel = { id: string; name: string; kind: string; agent_id: string | null; is_active: boolean };

const DEPT: Record<string, string> = {
  sales: "Продажи",
  accounting: "Бухгалтерия",
  digital: "Digital",
  general: "Общее",
  supply: "Снабжение",
};

export default function StaffPage() {
  const router = useRouter();
  const allowed = useDeskAdmin();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [form, setForm] = useState({
    name: "",
    role_title: "Менеджер по продажам",
    department: "sales",
    audience: "client",
    goal: "",
    tone: "дружелюбный, деловой",
    system_prompt: "",
    pipeline_id: "",
  });
  const [error, setError] = useState("");

  async function load() {
    const [a, p, c] = await Promise.all([
      api<Agent[]>("/api/v1/desk/agents"),
      api<Pipeline[]>("/api/v1/desk/pipelines"),
      api<Channel[]>("/api/v1/desk/channels"),
    ]);
    setAgents(a);
    setPipelines(p);
    setChannels(c);
    if (!form.pipeline_id && p[0]) setForm((f) => ({ ...f, pipeline_id: p[0].id }));
  }

  useEffect(() => {
    if (!allowed) return;
    load().catch((e) => setError(String(e.message || e)));
  }, [allowed]);

  async function onDelete(agent: Agent) {
    if (!window.confirm(`Удалить агента «${agent.name}»? Переписки и сделки останутся, каналы отвяжутся.`)) return;
    setError("");
    try {
      await api(`/api/v1/desk/agents/${agent.id}`, { method: "DELETE" });
      setAgents((rows) => rows.filter((row) => row.id !== agent.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    const created = await api<Agent>("/api/v1/desk/agents", {
      method: "POST",
      body: JSON.stringify({
        ...form,
        pipeline_id: form.audience === "client" ? null : form.pipeline_id || null,
        qualification_schema: {
          required: ["business", "cash_registers", "city"],
          properties: {
            business: { type: "string" },
            cash_registers: { type: "string" },
            city: { type: "string" },
          },
        },
      }),
    });
    router.push(`/desk/staff/${created.id}`);
  }

  if (!allowed) return null;

  return (
    <>
      <h1 className="page-title">Агенты</h1>
      <p className="page-sub">
        У каждого своя воронка и свои каналы. Карточка уходит коллеге, переписки между сотрудниками нет.
      </p>
      {error && <p className="error">{error}</p>}

      <div className="card" style={{ marginBottom: "1rem" }}>
        <div className="org-tree">
          <div className="org-root">WorldCashbox</div>
          <div className="org-branches">
            {agents
              .filter((a) => a.audience !== "internal")
              .map((a) => {
                const own = channels.filter((c) => c.agent_id === a.id);
                return (
                  <div key={a.id} className="org-branch">
                    <strong>{a.name}</strong>
                    <div style={{ color: "var(--muted)", fontSize: "0.82rem", marginTop: "0.15rem" }}>
                      {a.role_title}
                      {" · "}
                      {DEPT[a.department || ""] || a.department}
                    </div>
                    <div className="org-channels">
                      {own.map((c) => (
                        <span key={c.id} className="chip">
                          {c.name}
                        </span>
                      ))}
                      {!own.length && <span style={{ color: "var(--muted)", fontSize: "0.8rem" }}>Каналов нет</span>}
                    </div>
                    <div style={{ display: "flex", gap: "0.4rem", marginTop: "0.7rem", flexWrap: "wrap" }}>
                      {a.pipeline_id && (
                        <Link href={`/desk/pipelines?pipeline=${a.pipeline_id}`} className="chip">
                          Воронка
                        </Link>
                      )}
                      <Link href={`/desk/staff/${a.id}`} className="chip">
                        Карточка
                      </Link>
                      <button className="btn secondary" type="button" onClick={() => void onDelete(a)}>
                        Удалить
                      </button>
                    </div>
                  </div>
                );
              })}
          </div>
          {!!agents.filter((a) => a.audience === "internal").length && (
            <p style={{ margin: "0.2rem 0 0", color: "var(--muted)", fontSize: "0.82rem" }}>
              Внутренние, без своей воронки:{" "}
              {agents
                .filter((a) => a.audience === "internal")
                .map((a) => a.name)
                .join(", ")}
            </p>
          )}
          {!agents.length && <p style={{ color: "var(--muted)" }}>Пока нет сотрудников</p>}
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <h3 style={{ marginTop: 0, fontSize: "1rem" }}>Все агенты</h3>
          <table className="table">
            <thead>
              <tr>
                <th>Имя</th>
                <th>Сфера</th>
                <th>Роль</th>
                <th>Статус</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {agents.map((a) => (
                <tr
                  key={a.id}
                  style={{ cursor: "pointer" }}
                  onClick={() => router.push(`/desk/staff/${a.id}`)}
                >
                  <td>
                    <strong>{a.name}</strong>
                    <div style={{ fontSize: "0.75rem", color: "var(--muted)" }}>
                      {a.audience === "internal" ? "для сотрудников" : "для клиентов"}
                    </div>
                  </td>
                  <td>{DEPT[a.department || ""] || a.department || "sales"}</td>
                  <td>{a.role_title}</td>
                  <td>{a.is_active ? "на линии" : "выкл"}</td>
                  <td>
                    <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                      <Link href={`/desk/staff/${a.id}`} className="chip" onClick={(e) => e.stopPropagation()}>
                        Открыть
                      </Link>
                      <button
                        className="btn secondary"
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void onDelete(a);
                        }}
                      >
                        Удалить
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <form className="card" onSubmit={onCreate}>
          <h3 style={{ marginTop: 0, fontSize: "1rem" }}>Новый сотрудник</h3>
          <div className="field">
            <label>Имя</label>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </div>
          <div className="field">
            <label>Роль</label>
            <input
              value={form.role_title}
              onChange={(e) => setForm({ ...form, role_title: e.target.value })}
            />
          </div>
          <div className="grid-2">
            <div className="field">
              <label>Сфера</label>
              <select
                value={form.department}
                onChange={(e) => setForm({ ...form, department: e.target.value })}
              >
                <option value="sales">Продажи</option>
                <option value="accounting">Бухгалтерия</option>
                <option value="digital">Digital</option>
                <option value="general">Общее</option>
                <option value="supply">Снабжение</option>
              </select>
            </div>
            <div className="field">
              <label>Для кого</label>
              <select
                value={form.audience}
                onChange={(e) => setForm({ ...form, audience: e.target.value })}
              >
                <option value="client">Клиенты</option>
                <option value="internal">Сотрудники</option>
              </select>
            </div>
          </div>
          <div className="field">
            <label>Цель</label>
            <textarea
              rows={3}
              value={form.goal}
              onChange={(e) => setForm({ ...form, goal: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Тон</label>
            <input value={form.tone} onChange={(e) => setForm({ ...form, tone: e.target.value })} />
          </div>
          <div className="field">
            <label>Инструкция</label>
            <textarea
              rows={5}
              value={form.system_prompt}
              onChange={(e) => setForm({ ...form, system_prompt: e.target.value })}
              placeholder="Как вести диалог, что собирать, когда звать менеджера…"
            />
          </div>
          {form.audience === "client" ? (
            <p style={{ color: "var(--muted)", fontSize: "0.85rem" }}>
              Для клиента создаётся своя воронка, не общая.
            </p>
          ) : (
            <div className="field">
              <label>Воронка</label>
              <select
                value={form.pipeline_id}
                onChange={(e) => setForm({ ...form, pipeline_id: e.target.value })}
              >
                <option value="">Без воронки</option>
                {pipelines.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <button className="btn" type="submit">
            Создать
          </button>
        </form>
      </div>
    </>
  );
}
