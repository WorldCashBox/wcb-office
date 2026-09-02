"use client";

import Link from "next/link";
import { useMemo } from "react";
import { GraphData, GraphEdge, GraphNode, ROLE_LABELS } from "@/lib/kb";
import { orthoPath, roleEdgeClass, truncateLabel } from "@/lib/kb-map-layout";

type Props = {
  graph: GraphData;
  centerId: string;
  height?: number;
};

type Box = {
  id: string;
  kind: GraphNode["kind"];
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  href: string;
  isCenter?: boolean;
};

function nodeById(nodes: GraphNode[], id: string) {
  return nodes.find((n) => n.id === id);
}

function sizeFor(kind: GraphNode["kind"], isCenter: boolean) {
  if (kind === "project" || kind === "board_project") {
    return { w: isCenter ? 168 : 148, h: isCenter ? 40 : 34 };
  }
  if (kind === "counterparty") return { w: isCenter ? 156 : 140, h: isCenter ? 36 : 32 };
  return { w: isCenter ? 156 : 140, h: isCenter ? 34 : 28 };
}

function stationPath(w: number, h: number): string {
  const c = Math.min(10, w * 0.12, h * 0.35);
  return [
    `M ${c} 0`,
    `L ${w - c} 0`,
    `L ${w} ${c}`,
    `L ${w} ${h - c}`,
    `L ${w - c} ${h}`,
    `L ${c} ${h}`,
    `L 0 ${h - c}`,
    `L 0 ${c}`,
    "Z",
  ].join(" ");
}

function attach(
  a: Box,
  b: Box
): { x1: number; y1: number; x2: number; y2: number } {
  if (Math.abs(a.x - b.x) < 12) {
    if (a.y <= b.y) {
      return { x1: a.x, y1: a.y + a.h / 2, x2: b.x, y2: b.y - b.h / 2 };
    }
    return { x1: a.x, y1: a.y - a.h / 2, x2: b.x, y2: b.y + b.h / 2 };
  }
  if (a.x < b.x) {
    return { x1: a.x + a.w / 2, y1: a.y, x2: b.x - b.w / 2, y2: b.y };
  }
  return { x1: a.x - a.w / 2, y1: a.y, x2: b.x + b.w / 2, y2: b.y };
}

export function EgoMap({ graph, centerId, height = 260 }: Props) {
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

    const projects = neighbors.filter((n) => n.kind === "project");
    const boardProjects = neighbors.filter((n) => n.kind === "board_project");
    const resources = neighbors.filter((n) => n.kind === "resource");
    const cps = neighbors.filter((n) => n.kind === "counterparty");

    const w = 720;
    const h = Math.max(
      height,
      200 + Math.max(resources.length, cps.length, projects.length, boardProjects.length) * 40
    );
    const cx = w / 2;
    const cy = h / 2;
    const boxes: Box[] = [];

    const cs = sizeFor(center.kind, true);
    boxes.push({
      id: center.id,
      kind: center.kind,
      x: cx,
      y: cy,
      w: cs.w,
      h: cs.h,
      label: center.label,
      href: center.href,
      isCenter: true,
    });

    const colGap = 210;
    projects.forEach((n, i) => {
      const s = sizeFor(n.kind, false);
      const step = s.w + 16;
      const span = (projects.length - 1) * step;
      boxes.push({
        id: n.id,
        kind: n.kind,
        x: cx - span / 2 + i * step,
        y: cy - 96,
        w: s.w,
        h: s.h,
        label: n.label,
        href: n.href,
      });
    });

    boardProjects.forEach((n, i) => {
      const s = sizeFor(n.kind, false);
      const step = s.w + 16;
      const span = (boardProjects.length - 1) * step;
      boxes.push({
        id: n.id,
        kind: n.kind,
        x: cx - span / 2 + i * step,
        y: cy + 96,
        w: s.w,
        h: s.h,
        label: n.label,
        href: n.href,
      });
    });

    resources.forEach((n, i) => {
      const s = sizeFor(n.kind, false);
      boxes.push({
        id: n.id,
        kind: n.kind,
        x: cx - colGap,
        y: cy - ((resources.length - 1) * 40) / 2 + i * 40,
        w: s.w,
        h: s.h,
        label: n.label,
        href: n.href,
      });
    });

    cps.forEach((n, i) => {
      const s = sizeFor(n.kind, false);
      boxes.push({
        id: n.id,
        kind: n.kind,
        x: cx + colGap,
        y: cy - ((cps.length - 1) * 42) / 2 + i * 42,
        w: s.w,
        h: s.h,
        label: n.label,
        href: n.href,
      });
    });

    // leftover kinds (shouldn't happen often)
    const placed = new Set(boxes.map((b) => b.id));
    neighbors
      .filter((n) => !placed.has(n.id))
      .forEach((n, i) => {
        const s = sizeFor(n.kind, false);
        boxes.push({
          id: n.id,
          kind: n.kind,
          x: cx,
          y: cy + 90 + i * 40,
          w: s.w,
          h: s.h,
          label: n.label,
          href: n.href,
        });
      });

    const boxById = new Map(boxes.map((b) => [b.id, b]));
    return { w, h, center, neighbors, relatedEdges, boxes, boxById, edgeByNeighbor };
  }, [graph, centerId, height]);

  if (!layout) {
    return <p className="empty-hint">Нет данных для схемы связей.</p>;
  }

  const { w, h, center, neighbors, relatedEdges, boxes, boxById, edgeByNeighbor } = layout;

  return (
    <div className="kb-ego">
      <svg className="kb-ego__svg kb-schematic" viewBox={`0 0 ${w} ${h}`} aria-hidden="true" focusable="false">
        {relatedEdges.map((e) => {
          const a = boxById.get(e.source);
          const b = boxById.get(e.target);
          if (!a || !b) return null;
          const ends = attach(a, b);
          return (
            <path
              key={e.id}
              d={orthoPath(ends.x1, ends.y1, ends.x2, ends.y2)}
              className={`kb-schematic__edge ${roleEdgeClass(e.role)} is-hot`}
              fill="none"
            />
          );
        })}
        {boxes.map((box) => (
          <g
            key={box.id}
            className={`kb-schematic__node kb-schematic__node--${box.kind}${box.isCenter ? " is-center is-hot" : ""}`}
            transform={`translate(${box.x}, ${box.y})`}
          >
            {box.kind === "counterparty" ? (
              <path
                d={stationPath(box.w, box.h)}
                className="kb-schematic__shape"
                transform={`translate(${-box.w / 2}, ${-box.h / 2})`}
              />
            ) : (
              <rect
                x={-box.w / 2}
                y={-box.h / 2}
                width={box.w}
                height={box.h}
                rx={box.kind === "project" || box.kind === "board_project" ? 5 : 3}
                className="kb-schematic__shape"
              />
            )}
            {box.kind === "project" || box.kind === "board_project" ? (
              <line
                x1={-box.w / 2 + 8}
                x2={-box.w / 2 + 8}
                y1={-box.h / 2 + 8}
                y2={box.h / 2 - 8}
                className="kb-schematic__accent"
              />
            ) : null}
            <text textAnchor="middle" dominantBaseline="central" className="kb-schematic__label">
              {truncateLabel(box.label, box.isCenter ? 18 : 14)}
            </text>
          </g>
        ))}
      </svg>

      {neighbors.length === 0 ? (
        <p className="empty-hint">Прямых связей нет.</p>
      ) : (
        <ul className="kb-ego__links" aria-label={`Связи вокруг ${center.label}`}>
          {neighbors.map((n) => {
            const edge = edgeByNeighbor.get(n.id);
            const role = edge?.label || (edge ? ROLE_LABELS[edge.role] : "") || "";
            const kindLabel =
              n.kind === "project"
                ? "проект"
                : n.kind === "board_project"
                  ? "доска"
                  : n.kind === "counterparty"
                    ? "площадка"
                    : "ресурс";
            return (
              <li key={n.id}>
                <Link href={n.href}>
                  {n.label}
                  <span className="kb-ego__links-meta">
                    {kindLabel}
                    {role ? ` (${role})` : ""}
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
