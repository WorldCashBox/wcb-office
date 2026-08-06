"use client";

import { useMemo, useRef, useState, WheelEvent, PointerEvent as ReactPointerEvent } from "react";
import { useRouter } from "next/navigation";
import { GraphData, GraphNode, ROLE_LABELS } from "@/lib/kb";

type Props = {
  graph: GraphData;
};

type Pos = { x: number; y: number };

const KIND_ORDER = ["project", "resource", "counterparty"] as const;

export function KbMap({ graph }: Props) {
  const router = useRouter();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 24, y: 24 });
  const drag = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  const layout = useMemo(() => {
    const projects = graph.nodes.filter((n) => n.kind === "project");
    const resources = graph.nodes.filter((n) => n.kind === "resource");
    const counterparties = graph.nodes.filter((n) => n.kind === "counterparty");

    const positions = new Map<string, Pos>();
    const colW = 280;
    const rowH = 56;
    const projectGap = 28;

    let y = 40;
    const maxProjectWidth = Math.max(projects.length, 1) * colW + 80;

    projects.forEach((p, pi) => {
      const px = 40 + pi * colW;
      positions.set(p.id, { x: px, y: 36 });
      const pid = p.id.replace(/^project:/, "");
      const byProject = resources.filter((r) => r.project_id === pid);
      byProject.forEach((r, ri) => {
        positions.set(r.id, { x: px, y: 110 + ri * rowH });
      });
      y = Math.max(y, 110 + byProject.length * rowH);
    });

    const placed = new Set(positions.keys());
    const orphans = resources.filter((r) => !placed.has(r.id));
    orphans.forEach((r, i) => {
      positions.set(r.id, { x: 40 + (projects.length % 6) * colW, y: y + 40 + i * rowH });
    });
    const afterOrphans = y + 40 + Math.max(orphans.length, 0) * rowH;

    const cpStartY = Math.max(afterOrphans + projectGap, 200);
    counterparties.forEach((c, i) => {
      const col = i % 4;
      const row = Math.floor(i / 4);
      positions.set(c.id, {
        x: maxProjectWidth + 40 + col * 200,
        y: cpStartY + row * 70,
      });
    });

    let maxX = 0;
    let maxY = 0;
    for (const p of positions.values()) {
      maxX = Math.max(maxX, p.x + 160);
      maxY = Math.max(maxY, p.y + 60);
    }

    return {
      positions,
      width: Math.max(maxX + 80, 900),
      height: Math.max(maxY + 80, 480),
      nodes: graph.nodes,
      edges: graph.edges,
    };
  }, [graph]);

  function onWheel(e: WheelEvent) {
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.08 : 0.08;
    setScale((s) => Math.min(2.2, Math.max(0.45, s + delta)));
  }

  function onPointerDown(e: ReactPointerEvent) {
    if ((e.target as HTMLElement).closest(".kb-map__node")) return;
    drag.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: ReactPointerEvent) {
    if (!drag.current) return;
    setPan({
      x: drag.current.panX + (e.clientX - drag.current.x),
      y: drag.current.panY + (e.clientY - drag.current.y),
    });
  }

  function onPointerUp() {
    drag.current = null;
  }

  if (!graph.nodes.length) {
    return <p className="empty-hint">Карта пуста — добавьте проекты и связи.</p>;
  }

  return (
    <div className="kb-map">
      <div className="kb-map__legend" aria-label="Легенда">
        {KIND_ORDER.map((kind) => (
          <span key={kind} className={`kb-map__legend-item kb-map__legend-item--${kind}`}>
            {kind === "project" ? "проект" : kind === "resource" ? "ресурс" : "площадка"}
          </span>
        ))}
        <span className="kb-map__legend-hint">колёсико — масштаб · перетащите фон</span>
      </div>
      <div
        ref={wrapRef}
        className="kb-map__viewport"
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
      >
        <svg
          className="kb-map__svg"
          width={layout.width}
          height={layout.height}
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})`,
            transformOrigin: "0 0",
          }}
        >
          {layout.edges.map((e) => {
            const a = layout.positions.get(e.source);
            const b = layout.positions.get(e.target);
            if (!a || !b) return null;
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            return (
              <g key={e.id}>
                <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="kb-map__edge" />
                <text x={mx} y={my - 3} className="kb-map__edge-label" textAnchor="middle">
                  {e.label || ROLE_LABELS[e.role] || e.role}
                </text>
              </g>
            );
          })}
          {layout.nodes.map((n) => {
            const p = layout.positions.get(n.id);
            if (!p) return null;
            return (
              <g
                key={n.id}
                className={`kb-map__node kb-map__node--${n.kind}`}
                transform={`translate(${p.x}, ${p.y})`}
                onClick={() => router.push(n.href)}
                role="link"
                tabIndex={0}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter" || ev.key === " ") {
                    ev.preventDefault();
                    router.push(n.href);
                  }
                }}
              >
                <rect x={-70} y={-18} width={140} height={36} rx={8} />
                <text textAnchor="middle" dominantBaseline="middle" className="kb-map__node-label">
                  {truncate(n.label, 18)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

function truncate(s: string, n: number) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

/** Build ego center node id from entity. */
export function graphNodeId(kind: GraphNode["kind"], id: string) {
  return `${kind}:${id}`;
}
