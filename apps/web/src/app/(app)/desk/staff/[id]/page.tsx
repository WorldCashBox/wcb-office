"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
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
  handoff_when: string;
  qualification_schema: Record<string, unknown>;
  is_active: boolean;
  pipeline_id: string | null;
};

type Pipeline = { id: string; name: string };

export default function StaffEditPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const allowed = useDeskAdmin();
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [form, setForm] = useState({
    name: "",
    role_title: "",
    department: "sales",
    audience: "client",
    goal: "",
    tone: "",
    system_prompt: "",
    handoff_when: "",
    pipeline_id: "",
    is_active: true,
    qualification_json: "",
  });
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      try {
        const [agent, p] = await Promise.all([
          api<Agent>(`/api/v1/desk/agents/${params.id}`),
          api<Pipeline[]>("/api/v1/desk/pipelines"),
        ]);
        setPipelines(p);
        setForm({
          name: agent.name,
          role_title: agent.role_title,
          department: agent.department || "sales",
          audience: agent.audience || "client",
          goal: agent.goal,
          tone: agent.tone,
          system_prompt: agent.system_prompt,
          handoff_when: agent.handoff_when,
          pipeline_id: agent.pipeline_id || "",
          is_active: agent.is_active,
          qualification_json: JSON.stringify(agent.qualification_schema || {}, null, 2),
        });
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
      }
    }
    if (!allowed) return;
    load();
  }, [params.id, allowed]);

  async function onSave(e: FormEvent) {
    e.preventDefault();
    setError("");
    setSaved(false);
    let qualification_schema: Record<string, unknown> = {};
    try {
      qualification_schema = JSON.parse(form.qualification_json || "{}");
    } catch {
      setError("Схема квалификации: невалидный JSON");
      return;
    }
    try {
      await api(`/api/v1/desk/agents/${params.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: form.name,
          role_title: form.role_title,
          department: form.department,
          audience: form.audience,
          goal: form.goal,
          tone: form.tone,
          system_prompt: form.system_prompt,
          handoff_when: form.handoff_when,
          pipeline_id: form.pipeline_id || null,
          is_active: form.is_active,
          qualification_schema,
        }),
      });
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function onDelete() {
    setError("");
    try {
      await api(`/api/v1/desk/agents/${params.id}`, { method: "DELETE" });
      router.push("/desk/staff");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  if (!allowed || loading) {
    return allowed ? <p className="page-sub">Загрузка…</p> : null;
  }

  return (
    <>
      <p style={{ marginBottom: "0.75rem" }}>
        <Link href="/desk/staff" style={{ color: "var(--muted)" }}>
          ← Все агенты
        </Link>
      </p>
      <h1 className="page-title">{form.name || "Сотрудник"}</h1>
      <p className="page-sub">Инструкция, цель и когда звать менеджера офиса.</p>
      {error && <p className="error">{error}</p>}
      {saved && <p style={{ color: "var(--accent)" }}>Сохранено</p>}

      <form className="card" onSubmit={onSave} style={{ maxWidth: 820 }}>
        <div className="grid-2">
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
          <textarea rows={3} value={form.goal} onChange={(e) => setForm({ ...form, goal: e.target.value })} />
        </div>
        <div className="field">
          <label>Тон</label>
          <input value={form.tone} onChange={(e) => setForm({ ...form, tone: e.target.value })} />
        </div>
        <div className="field">
          <label>Инструкция</label>
          <p style={{ color: "var(--muted)", fontSize: "0.82rem", margin: "0 0 0.35rem" }}>
            Так этот сотрудник говорит с клиентом. Здесь же напишите, как представляться. Для другого
            человека откройте его карточку в списке сотрудников — код для этого менять не нужно. Цены и
            наличие с worldcashbox.ru подставляются сами.
          </p>
          <textarea
            rows={14}
            value={form.system_prompt}
            onChange={(e) => setForm({ ...form, system_prompt: e.target.value })}
          />
        </div>
        <div className="field">
          <label>Когда звать менеджера</label>
          <textarea
            rows={2}
            value={form.handoff_when}
            onChange={(e) => setForm({ ...form, handoff_when: e.target.value })}
          />
        </div>
        <div className="field">
          <label>Что собирать (JSON)</label>
          <textarea
            rows={10}
            value={form.qualification_json}
            onChange={(e) => setForm({ ...form, qualification_json: e.target.value })}
            style={{ fontFamily: "ui-monospace, Consolas, monospace", fontSize: "0.85rem" }}
          />
        </div>
        <div className="grid-2">
          <div className="field">
            <label>Воронка</label>
            <select
              value={form.pipeline_id}
              onChange={(e) => setForm({ ...form, pipeline_id: e.target.value })}
            >
              <option value="">—</option>
              {pipelines.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Статус</label>
            <select
              value={form.is_active ? "1" : "0"}
              onChange={(e) => setForm({ ...form, is_active: e.target.value === "1" })}
            >
              <option value="1">на линии</option>
              <option value="0">выкл</option>
            </select>
          </div>
        </div>
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <button className="btn" type="submit">
            Сохранить
          </button>
          <button className="btn secondary" type="button" onClick={() => router.push("/desk/staff")}>
            Назад
          </button>
        </div>
        <div
          style={{
            marginTop: "1.5rem",
            paddingTop: "1rem",
            borderTop: "1px solid var(--border)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "1rem",
            flexWrap: "wrap",
          }}
        >
          <div>
            <div style={{ fontWeight: 600, fontSize: "0.9rem" }}>Удаление</div>
            <p style={{ margin: "0.25rem 0 0", color: "var(--muted)", fontSize: "0.82rem" }}>
              Переписки и сделки останутся. Каналы этого агента отвяжутся.
            </p>
          </div>
          {confirmDelete ? (
            <div style={{ display: "flex", gap: "0.4rem" }}>
              <button className="btn danger" type="button" onClick={() => void onDelete()}>
                Удалить агента
              </button>
              <button className="btn secondary" type="button" onClick={() => setConfirmDelete(false)}>
                Отмена
              </button>
            </div>
          ) : (
            <button className="btn danger" type="button" onClick={() => setConfirmDelete(true)}>
              Удалить агента
            </button>
          )}
        </div>
      </form>
    </>
  );
}
