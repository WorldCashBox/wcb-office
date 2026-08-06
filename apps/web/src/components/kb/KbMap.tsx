"use client";

import { useMemo, useRef, useState, WheelEvent, PointerEvent as ReactPointerEvent } from "react";
import { useRouter } from "next/navigation";
import { GraphData, GraphNode, ROLE_LABELS } from "@/lib/kb";

type Props = {
  graph: GraphData;
};

type Pos = { x: number; y: number };

const KIND_ORDER = ["project", "resource", "counterparty"] as const;
const COL_W = 220;
const ROW_H = 52;

export function KbMap({ graph }: Props) {
  const router = useRouter();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.85);
  const [pan, setPan] = useState({ x: 16, y: 16 });
  const [focusProjectId, setFocusProjectId] = useState<string | "all">("all");
  const drag = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  const projectOptions = useMemo(
    () =>
      graph.nodes
        .filter((n) => n.kind === "project")
        .slice()
        .sort((a, b) => a.label.localeCompare(b.label, "ru")),
    [graph.nodes]
  );

  const layout = useMemo(() => {
    const projects = graph.nodes.filter((n) => n.kind === "project");
    const resources = graph.nodes.filter((n) => n.kind === "resource");
    const counterparties = graph.nodes.filter((n) => n.kind === "counterparty");

    const visibleProjects =
      focusProjectId === "all"
        ? projects
        : projects.filter((p) => p.id === `project:${focusProjectId}` || p.project_id === focusProjectId);

    const visibleProjectIds = new Set(
      visibleProjects.map((p) => p.id.replace(/^project:/, ""))
    );

    const visibleResources =
      focusProjectId === "all"
        ? resources
        : resources.filter((r) => r.project_id && visibleProjectIds.has(r.project_id));

    const visibleResourceIds = new Set(visibleResources.map((r) => r.id));
    const visibleNodeIds = new Set<string>([
      ...visibleProjects.map((p) => p.id),
      ...visibleResources.map((r) => r.id),
    ]);

    const positions = new Map<string, Pos>();
    const cols = Math.min(Math.max(visibleProjects.length, 1), 4);
    let y = 40;

    visibleProjects.forEach((p, pi) => {
      const col = pi % cols;
      const row = Math.floor(pi / cols);
      const px = 40 + col * COL_W;
      const py = 36 + row * 220;
      positions.set(p.id, { x: px, y: py });
      const pid = p.id.replace(/^project:/, "");
      const byProject = visibleResources.filter((r) => r.project_id === pid);
      byProject.forEach((r, ri) => {
        positions.set(r.id, { x: px, y: py + 70 + ri * ROW_H });
      });
      y = Math.max(y, py + 70 + byProject.length * ROW_H);
    });

    const placed = new Set(positions.keys());
    const orphans = visibleResources.filter((r) => !placed.has(r.id));
    orphans.forEach((r, i) => {
      positions.set(r.id, { x: 40, y: y + 40 + i * ROW_H });
      visibleNodeIds.add(r.id);
    });
    const afterOrphans = y + 40 + Math.max(orphans.length, 0) * ROW_H;

    const linkedCpIds = new Set<string>();
    for (const e of graph.edges) {
      if (e.role === "belongs_to") continue;
      const srcRes = e.source.startsWith("resource:") && visibleResourceIds.has(e.source);
      const tgtRes = e.target.startsWith("resource:") && visibleResourceIds.has(e.target);
      if (srcRes && e.target.startsWith("counterparty:")) linkedCpIds.add(e.target);
      if (tgtRes && e.source.startsWith("counterparty:")) linkedCpIds.add(e.source);
    }

    const visibleCps =
      focusProjectId === "all"
        ? counterparties
        : counterparties.filter((c) => linkedCpIds.has(c.id));

    const cpStartY = Math.max(afterOrphans + 40, 180);
    const cpCols = 3;
    visibleCps.forEach((c, i) => {
      const col = i % cpCols;
      const row = Math.floor(i / cpCols);
      positions.set(c.id, {
        x: 40 + cols * COL_W + 40 + col * 180,
        y: cpStartY + row * 64,
      });
      visibleNodeIds.add(c.id);
    });

    let maxX = 0;
    let maxY = 0;
    for (const p of positions.values()) {
      maxX = Math.max(maxX, p.x + 140);
      maxY = Math.max(maxY, p.y + 50);
    }

    const edges = graph.edges.filter(
      (e) => visibleNodeIds.has(e.source) && visibleNodeIds.has(e.target)
    );

    return {
      positions,
      width: Math.max(maxX + 60, 720),
      height: Math.max(maxY + 60, 420),
      nodes: graph.nodes.filter((n) => visibleNodeIds.has(n.id)),
      edges,
    };
  }, [graph, focusProjectId]);

  function setZoom(next: number) {
    setScale(Math.min(2.2, Math.max(0.4, next)));
  }

  function onWheel(e: WheelEvent) {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.08 : 0.08;
    setZoom(scale + delta);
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
    return <p className="empty-hint">Карта пуста: добавьте проекты и связи.</p>;
  }

  return (
    <div className="kb-map">
      <div className="kb-map__toolbar">
        <div className="kb-map__legend" aria-label="Легенда">
          {KIND_ORDER.map((kind) => (
            <span key={kind} className={`kb-map__legend-item kb-map__legend-item--${kind}`}>
              {kind === "project" ? "проект" : kind === "resource" ? "ресурс" : "площадка"}
            </span>
          ))}
        </div>
        <div className="kb-map__controls">
          <label className="kb-map__focus">
            <span className="visually-hidden">Проект на карте</span>
            <select
              value={focusProjectId}
              onChange={(e) => setFocusProjectId(e.target.value as string | "all")}
            >
              <option value="all">Все проекты</option>
              {projectOptions.map((p) => (
                <option key={p.id} value={p.project_id || p.id.replace(/^project:/, "")}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <div className="kb-map__zoom" role="group" aria-label="Масштаб">
            <button type="button" className="btn" onClick={() => setZoom(scale - 0.15)} aria-label="Уменьшить">
              −
            </button>
            <button type="button" className="btn" onClick={() => setZoom(1)} aria-label="Масштаб 100%">
              {Math.round(scale * 100)}%
            </button>
            <button type="button" className="btn" onClick={() => setZoom(scale + 0.15)} aria-label="Увеличить">
              +
            </button>
          </div>
        </div>
      </div>
      <p className="kb-map__legend-hint">перетащите фон · Ctrl/⌘ + колёсико для масштаба</p>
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
                aria-label={n.label}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter" || ev.key === " ") {
                    ev.preventDefault();
                    router.push(n.href);
                  }
                }}
              >
                <title>{n.label}</title>
                <rect x={-68} y={-16} width={136} height={32} rx={8} />
                <text textAnchor="middle" dominantBaseline="middle" className="kb-map__node-label">
                  {truncate(n.label, 16)}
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
