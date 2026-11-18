"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { formatDueDate } from "@/lib/tasks/utils";
import styles from "./OfficeDeadlineChart.module.css";

type DueTask = { id: string; title: string; dueDate: string | null };

const periods = [7, 14, 30] as const;
const chartWidth = 640;
const chartHeight = 142;
const labelDate = new Intl.DateTimeFormat("ru", { day: "numeric", month: "short" });

function deadlineKey(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

export function OfficeDeadlineChart({ tasks }: { tasks: DueTask[] }) {
  const [days, setDays] = useState<(typeof periods)[number]>(30);
  const [selected, setSelected] = useState<string | null>(null);
  const [pointing, setPointing] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const today = new Date();
  const groups = new Map<string, DueTask[]>();
  for (const task of tasks) {
    const key = task.dueDate;
    if (!key) continue;
    const bucket = groups.get(key) ?? [];
    bucket.push(task);
    groups.set(key, bucket);
  }
  const points = Array.from({ length: days }, (_, index) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - days + index);
    const key = deadlineKey(date);
    return { key, label: labelDate.format(date), tasks: groups.get(key) ?? [] };
  });
  const inPeriod = points.reduce((total, point) => total + point.tasks.length, 0);
  let running = 0;
  const ceiling = Math.max(inPeriod, 1);
  const series = points.map(({ tasks: group }, index) => {
    running += group.length;
    return {
      x: index / (points.length - 1) * chartWidth,
      daily: chartHeight - group.length / ceiling * (chartHeight - 16),
      total: chartHeight - running / ceiling * (chartHeight - 16),
    };
  });
  const totalLine = series.map((point, index) =>
    `${index ? "L" : "M"}${point.x},${point.total}`,
  ).join(" ");
  const barWidth = Math.min(18, chartWidth / points.length * 0.65);
  const active = points.find(({ key }) => key === (pointing ?? selected)) ?? points.at(-1)!;
  const periodShare = tasks.length ? Math.round(inPeriod / tasks.length * 100) : 0;

  return (
    <div className={styles.card}>
      <div className={styles.tools}>
        <div className={styles.periods} aria-label="Период просрочки">
          {periods.map((period) => (
            <button type="button" key={period} aria-pressed={days === period}
              onClick={() => { setDays(period); setSelected(null); setPointing(null); }}>
              {period} дн.
            </button>
          ))}
        </div>
        <button className={styles.detailsButton} type="button" onClick={() => dialog.current?.showModal()}>
          Детали <span aria-hidden="true">↗</span>
        </button>
      </div>
      <div className={styles.visuals}>
        <div className={styles.graph}>
          <div className={styles.plot} onMouseLeave={() => setPointing(null)}>
            <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} preserveAspectRatio="none" aria-hidden="true">
              <path className={styles.area} key={`area-${days}`} d={`${totalLine} L${chartWidth},${chartHeight} L0,${chartHeight} Z`} />
              <path className={styles.total} key={`total-${days}`} d={totalLine} vectorEffect="non-scaling-stroke" />
              <g className={styles.daily} key={days}>
                {series.map(({ x, daily }) => (
                  <rect key={x} x={x - barWidth / 2} y={daily} width={barWidth} height={chartHeight - daily} rx="2" />
                ))}
              </g>
            </svg>
            <div className={styles.points} role="group" aria-label="Даты с просрочками">
              {points.map(({ key, label, tasks: group }, index) => (
                <button type="button" key={key} style={{ left: (index / (points.length - 1)) * 100 + "%", width: 100 / (points.length - 1) + "%" }}
                  tabIndex={active.key === key ? 0 : -1}
                  onKeyDown={(event) => {
                    const next = event.key === "ArrowLeft" ? event.currentTarget.previousElementSibling
                      : event.key === "ArrowRight" ? event.currentTarget.nextElementSibling : null;
                    if (next instanceof HTMLButtonElement) {
                      event.preventDefault();
                      next.focus();
                    }
                  }}
                  onMouseEnter={() => setPointing(key)} onFocus={() => setSelected(key)}
                  onClick={() => setSelected(key)} data-active={active.key === key}
                  aria-label={`${label}, задач: ${group.length}`} />
              ))}
            </div>
          </div>
          <div className={styles.axis} aria-hidden="true">
            <span>{points[0].label}</span><span>{points[Math.floor(points.length / 2)].label}</span><span>{points.at(-1)?.label}</span>
          </div>
          <p className={styles.readout} aria-live="polite"><strong>{active.label}</strong><span>Задач со сроком на эту дату: {active.tasks.length}</span></p>
          <div className={styles.legend}><span>За день</span><span>Накоплено за период</span></div>
        </div>
        <div className={styles.breakdown}>
          <div className={styles.ring} style={{ background: `conic-gradient(var(--office-chart-primary, #287652) ${periodShare}%, var(--office-soft, #e7eee8) 0)` }} aria-hidden="true">
            <strong>{inPeriod}<small>из {tasks.length}</small></strong>
          </div>
          <p>Срок пришёлся на выбранный период</p>
        </div>
      </div>
      <dialog className={styles.dialog} ref={dialog} aria-labelledby="office-deadline-detail-title">
        <header><div>
          <h3 id="office-deadline-detail-title">Просроченные задачи</h3>
          <p>За {days} дн. · {inPeriod} из {tasks.length}</p>
        </div><button type="button" aria-label="Закрыть детали" onClick={() => dialog.current?.close()}>×</button></header>
        {inPeriod ? (
          <ul>{points.flatMap((point) => point.tasks).map(({ id, title, dueDate }) => (
            <li key={id}><Link href={`/tasks?view=board&card=${encodeURIComponent(id)}`}>{title}</Link><small>{formatDueDate(dueDate)}</small></li>
          ))}</ul>
        ) : <p>За этот период нет просроченных задач.</p>}
        <Link href="/tasks?view=board&filter=my-overdue">Открыть все на доске <span aria-hidden="true">→</span></Link>
      </dialog>
    </div>
  );
}
