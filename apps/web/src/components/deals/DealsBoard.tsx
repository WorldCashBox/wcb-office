"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  DEAL_STAGES,
  type Deal,
  initials,
  money,
  STAGE_LABEL,
} from "@/lib/deals";

type Props = {
  deals: Deal[];
  isBoss: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onStage: (id: string, stage: string) => Promise<void>;
  onCreate: (input: { title: string; client: string; amount: number }) => Promise<void>;
};

export function DealsBoard({
  deals,
  isBoss,
  selectedId,
  onSelect,
  onStage,
  onCreate,
}: Props) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [overStage, setOverStage] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [client, setClient] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const wasDraggingRef = useRef(false);

  const byStage = useMemo(() => {
    const map = new Map<string, Deal[]>();
    for (const s of DEAL_STAGES) map.set(s.id, []);
    for (const d of deals) {
      const key = STAGE_LABEL[d.stage] ? d.stage : "new";
      (map.get(key) ?? map.get("new")!).push(d);
    }
    return map;
  }, [deals]);

  useEffect(() => {
    if (draggingId) wasDraggingRef.current = true;
  }, [draggingId]);

  async function submitCreate(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    try {
      await onCreate({
        title: title.trim(),
        client: client.trim(),
        amount: Number(amount || 0),
      });
      setTitle("");
      setClient("");
      setAmount("");
      setCreating(false);
    } finally {
      setBusy(false);
    }
  }

  function openCard(id: string) {
    if (wasDraggingRef.current) {
      wasDraggingRef.current = false;
      return;
    }
    onSelect(id);
  }

  return (
    <div className="board-canvas" id="deals-panel-board" role="tabpanel" aria-labelledby="deals-tab-board">
      <div className="board-scroll">
        {DEAL_STAGES.map((stage) => {
          const rows = byStage.get(stage.id) ?? [];
          return (
            <section
              key={stage.id}
              className={`board-column${overStage === stage.id ? " is-drop-target" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setOverStage(stage.id);
              }}
              onDragLeave={() => {
                setOverStage((cur) => (cur === stage.id ? null : cur));
              }}
              onDrop={async (e) => {
                e.preventDefault();
                const id = e.dataTransfer.getData("text/deal-id") || draggingId;
                setOverStage(null);
                setDraggingId(null);
                if (!id) return;
                const deal = deals.find((d) => d.id === id);
                if (!deal || deal.stage === stage.id) return;
                await onStage(id, stage.id);
              }}
            >
              <div className="board-column__inner">
                <header className="board-column__head">
                  <h2 className="board-column__title">{stage.label}</h2>
                  <span className="board-column__count">{rows.length}</span>
                </header>
                <div className={`board-column__cards${overStage === stage.id ? " is-over" : ""}`}>
                  <div className="board-column__stack">
                    {rows.length === 0 ? (
                      <div className="board-empty">Пусто</div>
                    ) : (
                      rows.map((d) => (
                        <div
                          key={d.id}
                          role="button"
                          tabIndex={0}
                          aria-label={`Сделка «${d.title}»`}
                          className={`board-card${draggingId === d.id ? " is-dragging" : ""}${
                            selectedId === d.id ? " is-selected" : ""
                          }`}
                          draggable
                          onDragStart={(e) => {
                            setDraggingId(d.id);
                            e.dataTransfer.setData("text/deal-id", d.id);
                            e.dataTransfer.effectAllowed = "move";
                          }}
                          onDragEnd={() => {
                            setDraggingId(null);
                            setOverStage(null);
                            window.setTimeout(() => {
                              wasDraggingRef.current = false;
                            }, 0);
                          }}
                          onClick={() => openCard(d.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              openCard(d.id);
                            }
                          }}
                        >
                          <div className="board-card__body">
                            <div className="board-card__top">
                              <span className="board-card__title">{d.title}</span>
                            </div>
                            {d.client ? (
                              <div className="board-card__projects">
                                <span className="board-chip deals-chip">{d.client}</span>
                              </div>
                            ) : null}
                            <div className="board-card__meta">
                              <div className="board-card__meta-left">
                                <span className="board-due an-num">{money(d.amount)}</span>
                              </div>
                              {isBoss && d.owner_name ? (
                                <div className="board-avatars" title={d.owner_name}>
                                  <span className="board-avatar deals-avatar">
                                    {initials(d.owner_name)}
                                  </span>
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
                {stage.id === "new" ? (
                  <div className="board-column__foot">
                    {creating ? (
                      <form className="board-inline-form" onSubmit={submitCreate}>
                        <input
                          className="input"
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          placeholder="Название"
                          autoFocus
                          required
                        />
                        <input
                          className="input"
                          value={client}
                          onChange={(e) => setClient(e.target.value)}
                          placeholder="Клиент"
                        />
                        <input
                          className="input input--num"
                          value={amount}
                          onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ""))}
                          placeholder="Сумма"
                          inputMode="numeric"
                        />
                        <div className="board-inline-actions">
                          <button className="btn btn-primary" type="submit" disabled={busy}>
                            Добавить
                          </button>
                          <button
                            className="btn"
                            type="button"
                            onClick={() => setCreating(false)}
                            disabled={busy}
                          >
                            Отмена
                          </button>
                        </div>
                      </form>
                    ) : (
                      <button
                        type="button"
                        className="board-add-card"
                        onClick={() => setCreating(true)}
                      >
                        + Сделка
                      </button>
                    )}
                  </div>
                ) : null}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
