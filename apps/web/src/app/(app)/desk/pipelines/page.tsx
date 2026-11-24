"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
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
};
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
  const pipelineId = useSearchParams().get("pipeline");
  const [board, setBoard] = useState<Board | null>(null);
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

  return (
    <>
      <h1 className="page-title">{board.pipeline.name}</h1>
      <p className="page-sub">
        Заявки по стадиям. Первая линия двигает карточки автоматически — можно перетащить вручную.
      </p>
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
                    Нет лидов на этой стадии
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