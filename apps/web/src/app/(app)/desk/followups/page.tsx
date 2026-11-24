"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/desk/api";

type Followup = {
  id: string;
  conversation_id: string;
  lead_id: string | null;
  run_at: string;
  message_hint: string;
  status: string;
};

export default function FollowupsPage() {
  const [items, setItems] = useState<Followup[]>([]);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  async function load() {
    setItems(await api<Followup[]>("/api/v1/desk/followups"));
  }

  useEffect(() => {
    load().catch((e) => setError(String(e.message || e)));
  }, []);

  async function cancel(id: string) {
    await api(`/api/v1/desk/followups/${id}/cancel`, { method: "POST" });
    await load();
  }

  async function runDue() {
    setInfo("");
    const res = await api<{ processed: number }>("/api/v1/desk/followups/run-due", { method: "POST" });
    setInfo(`Обработано: ${res.processed}`);
    await load();
  }

  return (
    <>
      <h1 className="page-title">Напоминания</h1>
      <p className="page-sub">Отложенные касания по диалогам. «Запустить сейчас» — обработать due вручную.</p>
      {error && <p className="error">{error}</p>}
      {info && <p style={{ color: "var(--accent)" }}>{info}</p>}
      <button className="btn" style={{ marginBottom: "1rem" }} onClick={runDue}>
        Запустить сейчас
      </button>
      <div className="card">
        <table className="table">
          <thead>
            <tr>
              <th>Когда</th>
              <th>Статус</th>
              <th>Подсказка</th>
              <th>Диалог</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {items.map((f) => (
              <tr key={f.id}>
                <td>{new Date(f.run_at).toLocaleString()}</td>
                <td>{f.status}</td>
                <td>{f.message_hint}</td>
                <td>
                  <code>{f.conversation_id.slice(0, 8)}</code>
                </td>
                <td>
                  {f.status === "scheduled" && (
                    <button className="btn secondary" onClick={() => cancel(f.id)}>
                      Отменить
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!items.length && <p style={{ color: "var(--muted)" }}>Пока нет напоминаний</p>}
      </div>
    </>
  );
}