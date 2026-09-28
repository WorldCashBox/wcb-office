"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Select } from "@/components/Select";
import { DEAL_STAGES, type Deal, type DealPatch, money, STAGE_LABEL } from "@/lib/deals";

type Props = {
  deal: Deal | null;
  isBoss: boolean;
  onClose: () => void;
  onSave: (id: string, patch: DealPatch) => Promise<void>;
};

type SaveState = "idle" | "saving" | "saved" | "error";

const STAGE_OPTIONS = DEAL_STAGES.map((s) => ({ value: s.id, label: s.label }));

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function DealModal({ deal, isBoss, onClose, onSave }: Props) {
  const [title, setTitle] = useState("");
  const [client, setClient] = useState("");
  const [amount, setAmount] = useState("");
  const [stage, setStage] = useState("new");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const panelRef = useRef<HTMLDivElement>(null);
  const openedRef = useRef<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!deal) {
      openedRef.current = null;
      return;
    }
    const isNew = openedRef.current !== deal.id;
    openedRef.current = deal.id;
    setTitle(deal.title);
    setClient(deal.client);
    setAmount(String(Math.round(Number(deal.amount || 0))));
    setStage(deal.stage);
    setSaveState("idle");
    if (isNew) {
      window.setTimeout(() => {
        panelRef.current?.querySelector<HTMLTextAreaElement>(".board-modal__title")?.focus();
      }, 0);
    }
  }, [deal]);

  useEffect(() => {
    if (!deal) return;
    const panel = panelRef.current;
    if (!panel) return;

    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== "Tab" || !panel) return;
      const nodes = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => !el.hasAttribute("disabled") && el.offsetParent !== null,
      );
      if (nodes.length === 0) return;
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [deal, onClose]);

  const markSaved = useCallback((ok: boolean) => {
    setSaveState(ok ? "saved" : "error");
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => setSaveState("idle"), 1800);
  }, []);

  async function persist(patch: DealPatch) {
    if (!deal) return;
    setSaveState("saving");
    try {
      await onSave(deal.id, patch);
      markSaved(true);
    } catch {
      markSaved(false);
    }
  }

  if (!deal) return null;

  return (
    <div
      className="board-modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className="board-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Сделка «${deal.title}»`}
      >
        <header className="board-modal__head">
          <div className="board-modal__head-main">
            <div className="board-modal__column">{STAGE_LABEL[stage] ?? stage}</div>
            <textarea
              className="board-modal__title"
              rows={2}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => {
                const next = title.trim();
                if (!next || next === deal.title) {
                  setTitle(deal.title);
                  return;
                }
                void persist({ title: next });
              }}
            />
          </div>
          <div className="board-modal__head-actions">
            <button type="button" className="board-modal__close" aria-label="Закрыть" onClick={onClose}>
              ×
            </button>
          </div>
        </header>

        <div className="board-modal__body board-modal__body--scroll">
          <div className="board-modal__details">
            <div className="board-meta-strip">
              <label className="board-field">
                <span>Этап</span>
                <Select
                  aria-label="Этап сделки"
                  value={stage}
                  options={STAGE_OPTIONS}
                  onChange={(next) => {
                    setStage(next);
                    if (next !== deal.stage) void persist({ stage: next });
                  }}
                />
              </label>
              <label className="board-field">
                <span>Сумма</span>
                <input
                  className="input input--num"
                  value={amount}
                  inputMode="numeric"
                  onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ""))}
                  onBlur={() => {
                    const n = Number(amount || 0);
                    if (!Number.isFinite(n) || n === deal.amount) {
                      setAmount(String(Math.round(Number(deal.amount || 0))));
                      return;
                    }
                    void persist({ amount: n });
                  }}
                />
                <span className="board-muted deals-modal__money">{money(Number(amount || 0))}</span>
              </label>
            </div>

            <label className="board-field">
              <span>Клиент</span>
              <input
                className="input"
                value={client}
                onChange={(e) => setClient(e.target.value)}
                onBlur={() => {
                  if (client.trim() === deal.client) return;
                  void persist({ client: client.trim() });
                }}
                placeholder="Название компании"
              />
            </label>

            {isBoss ? (
              <div className="board-field">
                <span>Ответственный</span>
                <p className="deals-modal__owner">{deal.owner_name || "—"}</p>
              </div>
            ) : null}
          </div>
        </div>

        <footer className="board-modal__foot">
          <span className="board-muted" aria-live="polite">
            {saveState === "saving"
              ? "Сохранение…"
              : saveState === "saved"
                ? "Сохранено"
                : saveState === "error"
                  ? "Ошибка сохранения"
                  : null}
          </span>
        </footer>
      </div>
    </div>
  );
}
