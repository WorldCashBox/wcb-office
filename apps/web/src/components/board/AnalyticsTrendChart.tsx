"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./OperationalAnalytics.module.css";

type Day = { date: string; received: number; closed: number };
export function AnalyticsTrendChart({ days, onPick }: {
  days: Day[]; onPick: (metric: "received" | "closed", date: string) => void;
}) {
  const [index, setIndex] = useState(days.length - 1);
  const [width, setWidth] = useState(960);
  const plotRef = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const element = plotRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(280, entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { setIndex(days.length - 1); }, [days[0]?.date, days.length]);
  if (!days.length) return null;
  const selected = days[Math.max(0, Math.min(index, days.length - 1))];
  const left = 36, right = 16, top = 16, bottom = 192;
  const step = (width - left - right) / days.length;
  const peak = Math.max(1, ...days.flatMap(d => [d.received, d.closed]));
  const ceiling = Math.max(2, Math.ceil(peak / 2) * 2);
  const x = (i: number) => left + step * (i + 0.5);
  const y = (n: number) => bottom - (n / ceiling) * (bottom - top);
  const line = (key: "received" | "closed") => days.map((d, i) => x(i) + "," + y(d[key])).join(" ");
  const label = (date: string) => date.split("-").reverse().join(".");
  const labels = [...new Set([0, Math.round((days.length - 1) / 3), Math.round(2 * (days.length - 1) / 3), days.length - 1])];
  return <div className={styles.trend}>
    <div className={styles.legend}><span><i className={styles.receivedColor} aria-hidden="true" />Поступило</span><span><i className={styles.closedColor} aria-hidden="true" />Закрыто</span></div>
    <svg ref={plotRef} className={styles.plot} viewBox={"0 0 " + width + " 226"} role="img" aria-label="Поступившие и закрытые заявки по дням"
      onPointerMove={e => {
        const box = e.currentTarget.getBoundingClientRect();
        const plotX = (e.clientX - box.left) / box.width * width;
        setIndex(Math.max(0, Math.min(days.length - 1, Math.floor((plotX - left) / step))));
      }}>
      {[0, ceiling / 2, ceiling].map(n => <g key={n}><line x1={left} x2={width - right} y1={y(n)} y2={y(n)} className={styles.gridLine} /><text x={left - 12} y={y(n) + 4} textAnchor="end" className={styles.axisLabel}>{n}</text></g>)}
      <line x1={x(Math.max(0, Math.min(index, days.length - 1)))} x2={x(Math.max(0, Math.min(index, days.length - 1)))} y1={top} y2={bottom} className={styles.cursorLine} />
      {days.length <= 31 ? days.map((d, i) => <g key={d.date}>
        <rect x={x(i) - Math.min(24, step * 0.32)} y={y(d.received)} width={Math.min(22, step * 0.28)} height={bottom - y(d.received)} rx="1" fill="var(--btn-primary-bg)" />
        <rect x={x(i) + 2} y={y(d.closed)} width={Math.min(22, step * 0.28)} height={bottom - y(d.closed)} rx="1" fill="var(--ink-secondary)" />
      </g>) : <>
        <polyline points={line("received")} fill="none" stroke="var(--btn-primary-bg)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        <polyline points={line("closed")} fill="none" stroke="var(--ink-secondary)" strokeWidth="2" strokeDasharray="5 3" vectorEffect="non-scaling-stroke" />
      </>}
      {labels.map(i => <text key={i} x={x(i)} y={218} textAnchor={i === 0 ? "start" : i === days.length - 1 ? "end" : "middle"} className={styles.axisLabel}>{days[i].date.slice(8) + "." + days[i].date.slice(5, 7)}</text>)}
    </svg>
    <input className={styles.dayRange} type="range" aria-label="День на графике" min={0} max={days.length - 1} value={Math.max(0, Math.min(index, days.length - 1))} onChange={e => setIndex(Number(e.target.value))} aria-valuetext={label(selected.date) + ", поступило " + selected.received + ", закрыто " + selected.closed} />
    <div className={styles.chartReadout}>
      <time dateTime={selected.date}>{label(selected.date)}</time>
      <button aria-label={label(selected.date) + ": поступило " + selected.received} onClick={() => onPick("received", selected.date)}>Поступило <strong>{selected.received}</strong></button>
      <button aria-label={label(selected.date) + ": закрыто " + selected.closed} onClick={() => onPick("closed", selected.date)}>Закрыто <strong>{selected.closed}</strong></button>
    </div>
  </div>;
}
