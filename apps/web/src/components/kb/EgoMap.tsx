"use client";

import Link from "next/link";
import { useMemo } from "react";
import { GraphData, GraphEdge, GraphNode } from "@/lib/kb";

type Props = {
  graph: GraphData;
  centerId: string;
  height?: number;
};

type Pos = { x: number; y: number };

function nodeById(nodes: GraphNode[], id: string) {
  return nodes.find((n) => n.id === id);
}

export function EgoMap({ graph, centerId, height = 220 }: Props) {
  const layout = useMemo(() => {
    const center = nodeById(graph.nodes, centerId);
    if (!center) return null;

    const relatedEdges: GraphEdge[] = graph.edges.filter(
      (e) => e.source === centerId || e.target === centerId
    );
    const neighborIds = new Set<string>();
    const edgeByNeighbor = new Map<string, GraphEdge>();
    for (const e of relatedEdges) {
      const other = e.source === centerId ? e.target : e.source;
      neighborIds.add(other);
      if (!edgeByNeighbor.has(other)) edgeByNeighbor.set(other, e);
    }
    const neighbors = [...neighborIds]
      .map((id) => nodeById(graph.nodes, id))
      .filter((n): n is GraphNode => Boolean(n));

    const w = 640;
    const h = height;
    const cx = w / 2;
    const cy = h / 2;
    const positions = new Map<string, Pos>();
    positions.set(centerId, { x: cx, y: cy });

    const radius = Math.min(w, h) * 0.34;
    neighbors.forEach((n, i) => {
      const angle = (Math.PI * 2 * i) / Math.max(neighbors.length, 1) - Math.PI / 2;
      positions.set(n.id, {
        x: cx + Math.cos(angle) * radius,
        y: cy + Math.sin(angle) * radius,
      });
    });

    return { w, h, center, neighbors, relatedEdges, positions, edgeByNeighbor };
  }, [graph, centerId, height]);

  if (!layout) {
    return <p className="empty-hint">Нет данных для ореола связей.</p>;
  }

  const { w, h, center, neighbors, relatedEdges, positions, edgeByNeighbor } = layout;

  return (
    <div className="kb-ego">
      <svg
        className="kb-ego__svg"
        viewBox={`0 0 ${w} ${h}`}
        aria-hidden="true"
        focusable="false"
      >
        {relatedEdges.map((e) => {
          const a = positions.get(e.source);
          const b = positions.get(e.target);
          if (!a || !b) return null;
          const mx = (a.x + b.x) / 2;
          const my = (a.y + b.y) / 2;
          return (
            <g key={e.id}>
              <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="kb-ego__edge" />
              <text x={mx} y={my - 4} className="kb-ego__edge-label" textAnchor="middle">
                {e.label}
              </text>
            </g>
          );
        })}
        {[center, ...neighbors].map((n) => {
          const p = positions.get(n.id);
          if (!p) return null;
          const isCenter = n.id === centerId;
          return (
            <g
              key={n.id}
              className={`kb-ego__node kb-ego__node--${n.kind}${isCenter ? " is-center" : ""}`}
              transform={`translate(${p.x}, ${p.y})`}
            >
              <circle r={isCenter ? 22 : 16} />
              <text y={isCenter ? 36 : 28} textAnchor="middle" className="kb-ego__label">
                {n.label.length > 22 ? `${n.label.slice(0, 20)}…` : n.label}
              </text>
            </g>
          );
        })}
      </svg>

      {neighbors.length === 0 ? (
        <p className="empty-hint">Прямых связей нет.</p>
      ) : (
        <ul className="kb-ego__links" aria-label={`Связи вокруг ${center.label}`}>
          {neighbors.map((n) => {
            const edge = edgeByNeighbor.get(n.id);
            const role = edge?.label || "";
            const kindLabel =
              n.kind === "project" ? "проект" : n.kind === "counterparty" ? "площадка" : "ресурс";
            return (
              <li key={n.id}>
                <Link href={n.href}>
                  {n.label}
                  <span className="kb-ego__links-meta">
                    {kindLabel}
                    {role ? ` · ${role}` : ""}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
