"use client";

import { FormEvent, useState } from "react";
import { Select } from "@/components/Select";
import { DEAL_STAGES, type Deal, money } from "@/lib/deals";

type Props = {
  deals: Deal[];
  isBoss: boolean;
  onSelect: (id: string) => void;
  onStage: (id: string, stage: string) => Promise<void>;
  onCreate: (input: { title: string; client: string; amount: number }) => Promise<void>;
};

const STAGE_OPTIONS = DEAL_STAGES.map((s) => ({ value: s.id, label: s.label }));

export function DealsList({ deals, isBoss, onSelect, onStage, onCreate }: Props) {
  const [title, setTitle] = useState("");
  const [client, setClient] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);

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
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="deals-list" id="deals-panel-list" role="tabpanel" aria-labelledby="deals-tab-list">
      <form className="deals-list__compose" onSubmit={submitCreate}>
        <input
          className="input"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Название"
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
        <button className="btn btn-primary" type="submit" disabled={busy}>
          Добавить
        </button>
      </form>

      {deals.length === 0 ? (
        <p className="muted">Пока нет сделок.</p>
      ) : (
        <div className="fin-table-wrap">
          <table className="fin-table deals-table">
            <thead>
              <tr>
                <th>Сделка</th>
                <th>Клиент</th>
                {isBoss ? <th>Ответственный</th> : null}
                <th>Сумма</th>
                <th>Этап</th>
              </tr>
            </thead>
            <tbody>
              {deals.map((d) => (
                <tr
                  key={d.id}
                  className="deals-table__row"
                  onClick={() => onSelect(d.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelect(d.id);
                    }
                  }}
                  tabIndex={0}
                  role="link"
                >
                  <td>
                    <div className="deals-table__title">{d.title}</div>
                  </td>
                  <td className="deals-table__client">{d.client || "—"}</td>
                  {isBoss ? <td>{d.owner_name || "—"}</td> : null}
                  <td className="deals-table__amount an-num">{money(d.amount)}</td>
                  <td
                    className="deals-table__stage-cell"
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                  >
                    <Select
                      className="deals-stage-select"
                      aria-label={`Этап: ${d.title}`}
                      value={d.stage}
                      options={STAGE_OPTIONS}
                      onChange={(next) => void onStage(d.id, next)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
