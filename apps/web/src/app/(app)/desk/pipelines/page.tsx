"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api } from "@/lib/desk/api";

type Stage = { id: string; name: string; color: string; position: number };
type Lead = {
  id: string;
  stage_id: string;
  contact_name: string;
  contact_phone: string;
  channel_kind: string;
  last_message_preview: string;
  fields: Record<string, unknown>;
  updated_at: string;
  waiting?: boolean;
};
type Funnel = { id: string; name: string };
type Board = { pipeline: { id: string; name: string; stages: Stage[] }; leads: Lead[] };

function partyLine(party: unknown) {
  if (!party || typeof party !== "object") return "";
  const row = party as { found?: boolean; kind_label?: string; name?: string };
  if (!row.found) return "";
  return [row.kind_label, row.name].filter(Boolean).join(" · ");
}

function workLine(work: unknown) {
  if (!work || typeof work !== "object") return "";
  const row = work as { agent?: string; note?: string };
  if (!row.note) return "";
  return [row.agent, row.note].filter(Boolean).join(": ");
}

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return "сейчас";
  if (m < 60) return `${m}м`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}ч`;
  return `${Math.floor(h / 24)}д`;
}

function PipelinesPage() {
  const router = useRouter();
  const pipelineId = useSearchParams().get("pipeline");
  const [board, setBoard] = useState<Board | null>(null);
  const [funnels, setFunnels] = useState<Funnel[]>([]);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const q = pipelineId ? `?pipeline_id=${encodeURIComponent(pipelineId)}` : "";
      const data = await api<Board>(`/api/v1/desk/pipelines/board${q}`);
      setBoard(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка загрузки");
    }
  }, [pipelineId]);

  useEffect(() => {
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    api<Funnel[]>("/api/v1/desk/pipelines")
      .then((rows) => setFunnels(rows.map((row) => ({ id: row.id, name: row.name }))))
      .catch(() => setFunnels([]));
  }, []);

  async function take(leadId: string) {
    await api(`/api/v1/desk/pipelines/leads/${leadId}/take`, { method: "POST" });
    await load();
  }

  async function move(leadId: string, stageId: string) {
    await api(`/api/v1/desk/pipelines/leads/${leadId}/move`, {
      method: "PATCH",
      body: JSON.stringify({ stage_id: stageId }),
    });
    await load();
  }

  if (!board) {
    return (
      <>
        <h1 className="page-title">Воронка</h1>
        <p className="page-sub">{error || "Загрузка…"}</p>
      </>
    );
  }

  const stages = [...board.pipeline.stages].sort((a, b) => a.position - b.position);
  const firstStageId = stages[0]?.id;
  const waiting = board.leads.filter((lead) => lead.waiting).length;

  return (
    <>
      <h1 className="page-title">{board.pipeline.name}</h1>
      <p className="page-sub">
        Заявки по этапам. Заявку берёт агент. Если 30 минут нет действий и менеджер не нажал «Взять в работу»,
        уведомление уходит Анищенко Карине Александровне и Даниилу.
      </p>
      {funnels.length > 1 && (
        <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap", marginBottom: "0.8rem" }}>
          {funnels.map((funnel) => (
            <button
              key={funnel.id}
              className={funnel.id === board.pipeline.id ? "btn" : "btn secondary"}
              type="button"
              onClick={() => router.replace(`/desk/pipelines?pipeline=${funnel.id}`)}
            >
              {funnel.name}
            </button>
          ))}
        </div>
      )}
      {waiting > 0 && (
        <p className="error">
          Не взяли в работу больше 30 минут: {waiting}. Руководители уже уведомлены или получат уведомление
          в ближайшую минуту.
        </p>
      )}
      {error && <p className="error">{error}</p>}
      <div className="kanban">
        {stages.map((stage) => {
          const leads = board.leads.filter((l) => l.stage_id === stage.id);
          return (
            <div
              key={stage.id}
              className="kanban-col"
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (dragging) move(dragging, stage.id);
                setDragging(null);
              }}
            >
              <div className="kanban-col-h">
                <span>
                  <span className="dot" style={{ background: stage.color }} />
                  {stage.name}
                </span>
                <span style={{ color: "var(--muted)" }}>{leads.length}</span>
              </div>
              <div className="kanban-body">
                {leads.map((lead) => (
                  <div
                    key={lead.id}
                    className="lead-card"
                    draggable
                    onDragStart={() => setDragging(lead.id)}
                  >
                    <h4>{lead.contact_name || "Без имени"}</h4>
                    {lead.waiting && (
                      <p style={{ color: "var(--danger)", fontWeight: 600 }}>30 минут без действий</p>
                    )}
                    {lead.fields?.takenAt ? (
                      <p>В работе{lead.fields.takenBy ? `: ${String(lead.fields.takenBy)}` : ""}</p>
                    ) : lead.stage_id === firstStageId ? (
                      <button className="btn secondary" type="button" onClick={() => void take(lead.id)}>
                        Взять в работу
                      </button>
                    ) : null}
                    <p>{lead.last_message_preview || "Нет сообщений"}</p>
                    {lead.fields?.transferred_from ? (
                      <p>
                        От {String(lead.fields.transferred_from)}
                        {lead.fields.transfer_note ? `: ${String(lead.fields.transfer_note)}` : ""}
                      </p>
                    ) : null}
                    {partyLine(lead.fields?.party) && <p>{partyLine(lead.fields.party)}</p>}
                    {workLine(lead.fields?.agent_work) && <p>{workLine(lead.fields.agent_work)}</p>}
                    <div className="meta">
                      <span className="chip">{lead.channel_kind}</span>
                      {lead.contact_phone && <span className="chip">{lead.contact_phone}</span>}
                      <span className="chip">{timeAgo(lead.updated_at)}</span>
                    </div>
                  </div>
                ))}
                {!leads.length && (
                  <p style={{ color: "var(--muted)", fontSize: "0.85rem", padding: "0.5rem" }}>
                    Нет заявок на этом этапе
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

export default function PipelinesRoute() {
  return (
    <Suspense fallback={null}>
      <PipelinesPage />
    </Suspense>
  );
}