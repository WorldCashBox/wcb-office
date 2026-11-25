"use client";
// Adapted from ComicBit/bb-plugin-genui 0.3.2 (Apache-2.0). See NOTICE.
import { useId, useState, useRef, useLayoutEffect, type SVGProps } from "react";
import { niceStep, stackSeries, type Segment } from "./chartMath";
import "./chart.css";

type Series={name:string;values:(number|null)[];color:string};
const PLOT_HEIGHT=200,PAD_TOP=8,PAD_BOTTOM=26,PAD_RIGHT=6,MIN_LABEL_SPACING=62,MAX_BAR_WIDTH=28,CHAR_WIDTH=6.2;
const COMPACT_FORMAT=new Intl.NumberFormat("ru-RU",{notation:"compact"});
const formatValue=(v:number,unit:string|null)=>v.toLocaleString("ru-RU")+(unit?" "+unit:"");
const withUnit=(v:string,unit:string|null)=>v+(unit?" "+unit:"");
const cn=(...s:(string|boolean|undefined)[])=>s.filter(Boolean).join(" ");
const NO_DATA=<p>Нет данных за этот период</p>;
const TOOLTIP="genui-tooltip",DRAW={},AREA={},GROW={},GROW_STAGGER_STEPS=0;
function ChartPath({entrance,...props}:SVGProps<SVGPathElement>&{entrance:unknown}){return <path {...props}/>;}
function Marker(props:SVGProps<SVGCircleElement>){return <circle {...props}/>;}
function useWidth<T extends HTMLElement>():[React.RefObject<T>,number] {
 const ref=useRef<T>(null);const [width,setWidth]=useState(0);
 useLayoutEffect(()=>{const el=ref.current;if(!el)return;setWidth(el.clientWidth);const o=new ResizeObserver(([e])=>setWidth(e.contentRect.width));o.observe(el);return()=>o.disconnect();},[]);return [ref,width];
}
function mouseLeave(clear:()=>void){return (event:React.PointerEvent)=>{if(event.pointerType==="mouse")clear();};}
function SeriesLegend({series}:{series:Series[];swatch?:string}){return <div className="genui-legend">{series.map(s=><span key={s.name}><i style={{background:s.color}}/>{s.name}</span>)}</div>}
export function GenuiChart({labels,series}:{labels:string[];series:Series[]}){return <div className="genui-chart"><XYChart type="line" labels={labels} series={series} unit={null} stacked={false}/></div>;}
export function barPath(x: number, width: number, from: number, to: number, rounded = true): string {
  const height = Math.abs(to - from);
  const r = rounded ? Math.min(3, width / 2, height) : 0;
  if (to <= from) {
    return `M${x},${from} V${to + r} Q${x},${to} ${x + r},${to} H${x + width - r} Q${x + width},${to} ${x + width},${to + r} V${from} Z`;
  }
  return `M${x},${from} V${to - r} Q${x},${to} ${x + r},${to} H${x + width - r} Q${x + width},${to} ${x + width},${to - r} V${from} Z`;
}

type Point = readonly [number, number];

/**
 * Monotone cubic interpolation (Fritsch–Carlson): a smooth line that never
 * overshoots its data, so a peak drawn is a peak measured.
 */
function smoothPath(points: readonly Point[]): string {
  if (points.length < 3) return points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x},${y}`).join(" ");
  const slopes = points.slice(1).map(([x, y], i) => (y - points[i]![1]) / (x - points[i]![0]));
  const tangents = points.map((_, i) => {
    if (i === 0) return slopes[0]!;
    if (i === points.length - 1) return slopes[i - 1]!;
    const before = slopes[i - 1]!;
    const after = slopes[i]!;
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  });
  let d = `M${points[0]![0]},${points[0]![1]}`;
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1]!;
    const [x1, y1] = points[i]!;
    const third = (x1 - x0) / 3;
    d += ` C${x0 + third},${y0 + tangents[i - 1]! * third} ${x1 - third},${y1 - tangents[i]! * third} ${x1},${y1}`;
  }
  return d;
}

function XYChart({
  type,
  labels,
  series,
  unit,
  stacked,
}: {
  type: "bar" | "line" | "area";
  labels: string[];
  series: Series[];
  unit: string | null;
  stacked: boolean;
}) {
  const [frame, width] = useWidth<HTMLDivElement>();
  const gradientId = useId();
  const [hover, setHover] = useState<number | null>(null);

  const count = Math.max(labels.length, ...series.map((entry) => entry.values.length));
  const segments: (Segment | null)[][] | null = stacked ? stackSeries(series.map((entry) => entry.values)) : null;
  /** Where series `seriesIndex` is drawn at `index`: its value, or its stack's top. */
  const top = (seriesIndex: number, index: number): number | null =>
    segments === null
      ? (series[seriesIndex]?.values[index] ?? null)
      : (segments[seriesIndex]?.[index]?.to ?? null);
  const values =
    segments === null
      ? series.flatMap((entry) => entry.values).filter((value) => value !== null)
      : segments.flat().flatMap((segment) => (segment === null ? [] : [segment.to]));

  if (count === 0 || values.length === 0) return NO_DATA;

  // Bars and areas always stand on zero; a line keeps zero unless its data sits far above it.
  const dataHigh = Math.max(...values);
  const dataLow = Math.min(...values);
  const keepZero = type !== "line" || dataLow <= 0 || dataLow < dataHigh * 0.5;
  const span = (keepZero ? Math.max(dataHigh, 0) - Math.min(dataLow, 0) : dataHigh - dataLow) || Math.abs(dataHigh) || 1;
  const step = Math.max(1, niceStep(span / 4));
  const ceiling = Math.ceil((keepZero ? Math.max(dataHigh, 0) : dataHigh) / step) * step || step;
  const bottom = Math.floor((keepZero ? Math.min(dataLow, 0) : dataLow) / step) * step;
  const ticks = Array.from({ length: Math.round((ceiling - bottom) / step) + 1 }, (_, i) => bottom + i * step);
  const tickLabels = ticks.map((tick) => withUnit(COMPACT_FORMAT.format(tick), unit));

  const padLeft = Math.max(...tickLabels.map((label) => label.length)) * CHAR_WIDTH + 10;
  const plotWidth = Math.max(1, width - padLeft - PAD_RIGHT);
  const height = PAD_TOP + PLOT_HEIGHT + PAD_BOTTOM;
  const y = (value: number) => PAD_TOP + ((ceiling - value) / (ceiling - bottom)) * PLOT_HEIGHT;
  const zero = y(Math.min(Math.max(0, bottom), ceiling));
  const band = plotWidth / count;
  const center = (index: number) => padLeft + band * (index + 0.5);
  const labelEvery = Math.max(1, Math.ceil(MIN_LABEL_SPACING / band));
  const labelChars = Math.max(3, Math.floor((band * labelEvery) / CHAR_WIDTH) - 1);

  // Side-by-side bars share a group; stacked bars are one column per label.
  const columns = stacked ? 1 : series.length;
  const gap = columns > 1 ? 3 : 0;
  const groupWidth = Math.min(band * 0.72, MAX_BAR_WIDTH * columns + gap * (columns - 1));
  const barWidth = (groupWidth - gap * (columns - 1)) / columns;

  const tooltipX = hover === null ? 0 : center(hover);
  const hoverTotal =
    hover === null || !stacked
      ? null
      : series.reduce<number | null>((sum, entry) => {
          const value = entry.values[hover] ?? null;
          return value === null ? sum : (sum ?? 0) + value;
        }, null);
  const summary = labels
    .map((label, index) =>
      [label, ...series.map((entry) => {
        const value = entry.values[index] ?? null;
        return value === null ? "" : `${entry.name || "value"} ${formatValue(value, unit)}`;
      })]
        .filter(Boolean)
        .join(" "),
    )
    .join("; ");

  const bar = (seriesIndex: number, index: number, color: string) => {
    const value = series[seriesIndex]?.values[index] ?? null;
    if (value === null) return null;
    let d: string;
    if (segments === null) {
      const x = center(index) - groupWidth / 2 + seriesIndex * (barWidth + gap);
      d = barPath(x, barWidth, zero, y(value));
    } else {
      const segment = segments[seriesIndex]?.[index] ?? null;
      if (segment === null || segment.from === segment.to) return null;
      const to = y(segment.to);
      let from = y(segment.from);
      // A hairline of air between stacked pieces, when the piece is tall enough to spare it.
      if (segment.from !== 0 && Math.abs(to - from) > 2) from += to < from ? -1 : 1;
      d = barPath(center(index) - groupWidth / 2, groupWidth, from, to, segment.outer);
    }
    return (
      <ChartPath
        key={`${seriesIndex}:${index}`}
        d={d}
        fill={color}
        opacity={hover === null || hover === index ? 1 : 0.35}
        // Grows from the zero line, left to right; a stack grows as one.
        entrance={{ ...GROW, delay: Math.min(index, GROW_STAGGER_STEPS) * 40 }}
        style={{ transformBox: "view-box", transformOrigin: `0 ${zero}px` }}
      />
    );
  };

  const lines = series.map((entry, seriesIndex) => {
    // Gaps (null values) split the line into separate runs.
    const runs: number[][] = [[]];
    entry.values.forEach((value, index) => {
      if (value === null) runs.push([]);
      else runs[runs.length - 1]!.push(index);
    });
    return runs
      .filter((run) => run.length > 0)
      .map((run, runIndex) => {
        const upper: Point[] = run.map((index) => [center(index), y(top(seriesIndex, index)!)]);
        const line = smoothPath(upper);
        let area: string | null = null;
        if (type === "area" && run.length > 1) {
          if (segments === null) {
            area = `${line} L${upper[upper.length - 1]![0]},${zero} L${upper[0]![0]},${zero} Z`;
          } else {
            // A band between this series' stack top and the stack under it.
            const lower: Point[] = run
              .map((index): Point => [center(index), y(segments[seriesIndex]![index]!.from)])
              .reverse();
            area = `${line} L${smoothPath(lower).slice(1)} Z`;
          }
        }
        return (
          <g key={`${seriesIndex}:${runIndex}`}>
            {area === null ? null : segments === null ? (
              <ChartPath d={area} fill={`url(#${gradientId}-${seriesIndex})`} entrance={AREA} />
            ) : (
              <ChartPath d={area} fill={entry.color} fillOpacity={0.22} entrance={AREA} />
            )}
            <ChartPath
              d={line}
              pathLength={1}
              fill="none"
              stroke={entry.color}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              entrance={DRAW}
            />
          </g>
        );
      });
  });

  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <SeriesLegend series={series} swatch={type === "line" ? "line" : "square"} />
      <div
        ref={frame}
        className="relative w-full min-w-0"
        style={{ height }}
        onPointerLeave={mouseLeave(() => setHover(null))}
      >
        {width === 0 ? null : (
          <svg width={width} height={height} role="img" aria-label={summary} className="block overflow-visible">
            {type === "area" && segments === null ? (
              <defs>
                {series.map((entry, seriesIndex) => (
                  <linearGradient key={seriesIndex} id={`${gradientId}-${seriesIndex}`} x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0%" stopColor={entry.color} stopOpacity={0.16} />
                    <stop offset="100%" stopColor={entry.color} stopOpacity={0} />
                  </linearGradient>
                ))}
              </defs>
            ) : null}
            {ticks.map((tick, index) => (
              <g key={tick}>
                <line
                  x1={padLeft}
                  x2={width - PAD_RIGHT}
                  y1={y(tick)}
                  y2={y(tick)}
                  stroke="var(--border)"
                  strokeOpacity={tick === 0 ? 1 : 0.55}
                  strokeDasharray={tick === 0 ? undefined : "2 3"}
                />
                <text
                  x={padLeft - 10}
                  y={y(tick)}
                  textAnchor="end"
                  dominantBaseline="middle"
                  className="fill-muted-foreground text-[10.5px] proportional-nums"
                >
                  {tickLabels[index]}
                </text>
              </g>
            ))}
            {labels.map((label, index) =>
              index % labelEvery === 0 ? (
                <text
                  key={index}
                  x={center(index)}
                  y={height - 6}
                  textAnchor="middle"
                  className="fill-muted-foreground text-[10.5px] proportional-nums"
                >
                  {label.length > labelChars ? `${label.slice(0, labelChars - 1)}…` : label}
                </text>
              ) : null,
            )}

            {type === "bar"
              ? series.map((entry, seriesIndex) => entry.values.map((_, index) => bar(seriesIndex, index, entry.color)))
              : lines}

            {type !== "bar" && hover !== null ? (
              <line
                x1={tooltipX}
                x2={tooltipX}
                y1={PAD_TOP}
                y2={PAD_TOP + PLOT_HEIGHT}
                stroke="var(--muted-foreground)"
                strokeOpacity={0.35}
              />
            ) : null}
            {type !== "bar"
              ? series.map((entry, seriesIndex) => {
                  // The latest point stays marked; hovering marks the hovered one.
                  const index = hover ?? entry.values.reduce<number>((last, value, i) => (value === null ? last : i), -1);
                  const value = top(seriesIndex, index);
                  if (value === null) return null;
                  return (
                    <Marker
                      key={seriesIndex}
                      cx={center(index)}
                      cy={y(value)}
                      r={3.5}
                      fill={entry.color}
                      stroke="var(--background)"
                      strokeWidth={2}
                    />
                  );
                })
              : null}

            {/* Hover targets: one transparent column per label. */}
            {Array.from({ length: count }, (_, index) => (
              <rect
                key={index}
                x={padLeft + band * index}
                y={PAD_TOP}
                width={band}
                height={PLOT_HEIGHT}
                fill="transparent"
                onPointerEnter={() => setHover(index)}
              />
            ))}
          </svg>
        )}
        {hover === null ? null : (
          <div
            role="status"
            className={cn(TOOLTIP, "top-0")}
            style={
              tooltipX > width / 2
                ? { right: width - tooltipX + 10 }
                : { left: tooltipX + 10 }
            }
          >
            <div className="mb-1 font-medium text-foreground">{labels[hover] ?? ""}</div>
            {series.map((entry) => {
              const value = entry.values[hover] ?? null;
              return (
                <div key={entry.name} className="flex items-center justify-between gap-3 leading-5">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <span aria-hidden className="size-2 rounded-[2px]" style={{ background: entry.color }} />
                    {entry.name || "Value"}
                  </span>
                  <span className="font-medium proportional-nums text-foreground">
                    {value === null ? "—" : formatValue(value, unit)}
                  </span>
                </div>
              );
            })}
            {hoverTotal === null ? null : (
              <div className="mt-1 flex items-center justify-between gap-3 border-t border-border pt-1 leading-5">
                <span className="text-muted-foreground">Total</span>
                <span className="font-medium proportional-nums text-foreground">{formatValue(hoverTotal, unit)}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

