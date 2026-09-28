"use client";

import { useMemo } from "react";
import { DEAL_STAGES, type Deal, money } from "@/lib/deals";

type Props = {
  deals: Deal[];
  isBoss: boolean;
};

export function DealsAnalytics({ deals, isBoss }: Props) {
  const stats = useMemo(() => {
    const byStage = DEAL_STAGES.map((s) => {
      const rows = deals.filter((d) => d.stage === s.id);
      const sum = rows.reduce((acc, d) => acc + Number(d.amount || 0), 0);
      return { ...s, count: rows.length, sum };
    });
    const open = byStage.filter((s) => s.id !== "won" && s.id !== "lost");
    const pipeline = open.reduce((a, s) => a + s.sum, 0);
    const pipelineCount = open.reduce((a, s) => a + s.count, 0);
    const won = byStage.find((s) => s.id === "won")!;
    const lost = byStage.find((s) => s.id === "lost")!;
    const decided = won.count + lost.count;
    const winRate = decided > 0 ? Math.round((won.count / decided) * 100) : null;
    const maxSum = Math.max(...byStage.map((s) => s.sum), 1);

    const owners = new Map<string, { name: string; count: number; sum: number; won: number }>();
    for (const d of deals) {
      const key = d.owner_id || "—";
      const cur = owners.get(key) ?? {
        name: d.owner_name || "Без ответственного",
        count: 0,
        sum: 0,
        won: 0,
      };
      cur.count += 1;
      cur.sum += Number(d.amount || 0);
      if (d.stage === "won") cur.won += 1;
      owners.set(key, cur);
    }
    const byOwner = [...owners.values()].sort((a, b) => b.sum - a.sum);

    return { byStage, pipeline, pipelineCount, won, lost, winRate, maxSum, byOwner };
  }, [deals]);

  return (
    <div
      className="deals-analytics"
      id="deals-panel-analytics"
      role="tabpanel"
      aria-labelledby="deals-tab-analytics"
    >
      <div className="deals-analytics__kpis">
        <div className="deals-analytics__kpi">
          <span className="deals-analytics__label">В воронке</span>
          <strong className="deals-analytics__value an-num">{stats.pipelineCount}</strong>
          <span className="deals-analytics__sub an-num">{money(stats.pipeline)}</span>
        </div>
        <div className="deals-analytics__kpi">
          <span className="deals-analytics__label">Выиграно</span>
          <strong className="deals-analytics__value an-num">{stats.won.count}</strong>
          <span className="deals-analytics__sub an-num">{money(stats.won.sum)}</span>
        </div>
        <div className="deals-analytics__kpi">
          <span className="deals-analytics__label">Отказы</span>
          <strong className="deals-analytics__value an-num">{stats.lost.count}</strong>
          <span className="deals-analytics__sub an-num">{money(stats.lost.sum)}</span>
        </div>
        <div className="deals-analytics__kpi">
          <span className="deals-analytics__label">Win rate</span>
          <strong className="deals-analytics__value an-num">
            {stats.winRate == null ? "—" : `${stats.winRate}%`}
          </strong>
          <span className="deals-analytics__sub">от закрытых</span>
        </div>
      </div>

      <section className="deals-analytics__block">
        <h2 className="deals-analytics__title">Воронка по этапам</h2>
        <ul className="deals-funnel">
          {stats.byStage.map((s) => (
            <li key={s.id} className="deals-funnel__row">
              <div className="deals-funnel__label">
                <span>{s.label}</span>
                  <span className="deals-funnel__meta an-num">
                    <span>{s.count}</span>
                    <span>{money(s.sum)}</span>
                  </span>
              </div>
              <div className="deals-funnel__track" aria-hidden="true">
                <div
                  className={`deals-funnel__bar deals-funnel__bar--${s.id}`}
                  style={{ width: `${Math.max(4, (s.sum / stats.maxSum) * 100)}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      </section>

      {isBoss && stats.byOwner.length > 0 ? (
        <section className="deals-analytics__block">
          <h2 className="deals-analytics__title">По ответственным</h2>
          <div className="fin-table-wrap">
            <table className="fin-table">
              <thead>
                <tr>
                  <th>Менеджер</th>
                  <th>Сделок</th>
                  <th>Сумма</th>
                  <th>Выиграно</th>
                </tr>
              </thead>
              <tbody>
                {stats.byOwner.map((o) => (
                  <tr key={o.name}>
                    <td>{o.name}</td>
                    <td className="an-num">{o.count}</td>
                    <td className="deals-table__amount an-num">{money(o.sum)}</td>
                    <td className="an-num">{o.won}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
