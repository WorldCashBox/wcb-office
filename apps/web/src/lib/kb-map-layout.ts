import { GraphData, GraphEdge, GraphNode, ROLE_LABELS, relationSentence } from "@/lib/kb";

export type Pos = { x: number; y: number };

export type NodeBox = {
  id: string;
  kind: GraphNode["kind"];
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  href: string;
  project_id?: string | null;
};

export type Lane = {
  projectId: string;
  x: number;
  width: number;
  label: string;
};

export type LayoutResult = {
  boxes: NodeBox[];
  boxById: Map<string, NodeBox>;
  edges: GraphEdge[];
  lanes: Lane[];
  width: number;
  height: number;
};

const PAD = 36;
const LANE_W = 188;
const LANE_GAP = 56;
const PROJ_W = 168;
const PROJ_H = 40;
const RES_W = 156;
const RES_H = 30;
const RES_GAP = 12;
const CP_W = 152;
const CP_H = 34;
const CP_GAP = 14;
const STACK_TOP = 28;

export function nodeSize(kind: GraphNode["kind"]): { w: number; h: number } {
  if (kind === "project") return { w: PROJ_W, h: PROJ_H };
  if (kind === "counterparty") return { w: CP_W, h: CP_H };
  return { w: RES_W, h: RES_H };
}

/** Orthogonal path between node centers (HVH or simple V/H). */
export function orthoPath(ax: number, ay: number, bx: number, by: number): string {
  const dx = Math.abs(bx - ax);
  const dy = Math.abs(by - ay);
  if (dx < 2) return `M ${ax} ${ay} L ${bx} ${by}`;
  if (dy < 2) return `M ${ax} ${ay} L ${bx} ${by}`;
  // Prefer HVH when going sideways to counterparties; VHV when mostly vertical in-lane
  if (dx > dy * 1.2) {
    const mx = Math.round((ax + bx) / 2);
    return `M ${ax} ${ay} L ${mx} ${ay} L ${mx} ${by} L ${bx} ${by}`;
  }
  const my = Math.round((ay + by) / 2);
  return `M ${ax} ${ay} L ${ax} ${my} L ${bx} ${my} L ${bx} ${by}`;
}

export function buildSchematicLayout(
  graph: GraphData,
  focusProjectId: string | "all"
): LayoutResult {
  const projects = graph.nodes
    .filter((n) => n.kind === "project")
    .slice()
    .sort((a, b) => a.label.localeCompare(b.label, "ru"));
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
  const boxes: NodeBox[] = [];
  const lanes: Lane[] = [];
  let maxLaneBottom = PAD;

  visibleProjects.forEach((p, pi) => {
    const laneX = PAD + pi * (LANE_W + LANE_GAP);
    const pid = p.id.replace(/^project:/, "");
    lanes.push({ projectId: pid, x: laneX, width: LANE_W, label: p.label });

    const cx = laneX + LANE_W / 2;
    const py = PAD + STACK_TOP + PROJ_H / 2;
    boxes.push({
      id: p.id,
      kind: "project",
      x: cx,
      y: py,
      w: PROJ_W,
      h: PROJ_H,
      label: p.label,
      href: p.href,
      project_id: pid,
    });

    const byProject = visibleResources
      .filter((r) => r.project_id === pid)
      .slice()
      .sort((a, b) => a.label.localeCompare(b.label, "ru"));

    byProject.forEach((r, ri) => {
      const ry = PAD + STACK_TOP + PROJ_H + 28 + ri * (RES_H + RES_GAP) + RES_H / 2;
      boxes.push({
        id: r.id,
        kind: "resource",
        x: cx,
        y: ry,
        w: RES_W,
        h: RES_H,
        label: r.label,
        href: r.href,
        project_id: r.project_id,
      });
      maxLaneBottom = Math.max(maxLaneBottom, ry + RES_H / 2);
    });

    if (byProject.length === 0) {
      maxLaneBottom = Math.max(maxLaneBottom, py + PROJ_H / 2);
    }
  });

  const placed = new Set(boxes.map((b) => b.id));
  const orphans = visibleResources.filter((r) => !placed.has(r.id));
  if (orphans.length) {
    const ox = PAD + LANE_W / 2;
    orphans.forEach((r, i) => {
      const ry = maxLaneBottom + 48 + i * (RES_H + RES_GAP) + RES_H / 2;
      boxes.push({
        id: r.id,
        kind: "resource",
        x: ox,
        y: ry,
        w: RES_W,
        h: RES_H,
        label: r.label,
        href: r.href,
        project_id: r.project_id,
      });
      maxLaneBottom = Math.max(maxLaneBottom, ry + RES_H / 2);
    });
  }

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

  const laneCount = Math.max(visibleProjects.length, 1);
  const cpColX = PAD + laneCount * (LANE_W + LANE_GAP) + 24 + CP_W / 2;
  const cpStartY = PAD + STACK_TOP + CP_H / 2;

  visibleCps
    .slice()
    .sort((a, b) => a.label.localeCompare(b.label, "ru"))
    .forEach((c, i) => {
      const cy = cpStartY + i * (CP_H + CP_GAP);
      boxes.push({
        id: c.id,
        kind: "counterparty",
        x: cpColX,
        y: cy,
        w: CP_W,
        h: CP_H,
        label: c.label,
        href: c.href,
      });
      maxLaneBottom = Math.max(maxLaneBottom, cy + CP_H / 2);
    });

  const boxById = new Map(boxes.map((b) => [b.id, b]));
  const visibleNodeIds = new Set(boxes.map((b) => b.id));
  const edges = graph.edges.filter(
    (e) => visibleNodeIds.has(e.source) && visibleNodeIds.has(e.target)
  );

  let maxX = cpColX + CP_W / 2 + PAD;
  let maxY = maxLaneBottom + PAD;
  for (const b of boxes) {
    maxX = Math.max(maxX, b.x + b.w / 2 + PAD);
    maxY = Math.max(maxY, b.y + b.h / 2 + PAD);
  }

  return {
    boxes,
    boxById,
    edges,
    lanes,
    width: Math.max(maxX, 640),
    height: Math.max(maxY, 360),
  };
}

export function edgeEndpoints(
  boxById: Map<string, NodeBox>,
  edge: GraphEdge
): { x1: number; y1: number; x2: number; y2: number } | null {
  const a = boxById.get(edge.source);
  const b = boxById.get(edge.target);
  if (!a || !b) return null;

  // Attach to facing edges for cleaner ortho
  let x1 = a.x;
  let y1 = a.y;
  let x2 = b.x;
  let y2 = b.y;

  if (edge.role === "belongs_to") {
    // project above resource: connect bottom of project to top of resource
    if (a.kind === "project" && b.kind === "resource") {
      y1 = a.y + a.h / 2;
      y2 = b.y - b.h / 2;
      x1 = a.x;
      x2 = b.x;
    } else if (b.kind === "project" && a.kind === "resource") {
      y1 = a.y - a.h / 2;
      y2 = b.y + b.h / 2;
      x1 = a.x;
      x2 = b.x;
    }
    return { x1, y1, x2, y2 };
  }

  // Sideways to counterparty: exit right/left
  if (a.kind === "counterparty" || b.kind === "counterparty") {
    const left = a.x <= b.x ? a : b;
    const right = a.x <= b.x ? b : a;
    if (a === left) {
      x1 = a.x + a.w / 2;
      x2 = b.x - b.w / 2;
    } else {
      x1 = a.x - a.w / 2;
      x2 = b.x + b.w / 2;
    }
    return { x1, y1: a.y, x2, y2: b.y };
  }

  return { x1, y1, x2, y2 };
}

export function connectedSet(nodeId: string, edges: GraphEdge[]): Set<string> {
  const hot = new Set<string>([nodeId]);
  for (const e of edges) {
    if (e.source === nodeId || e.target === nodeId) {
      hot.add(e.source);
      hot.add(e.target);
      hot.add(e.id);
    }
  }
  return hot;
}

export function neighborLinks(
  nodeId: string,
  graph: GraphData,
  boxById: Map<string, NodeBox>
): { edge: GraphEdge; other: NodeBox; sentence: string }[] {
  const out: { edge: GraphEdge; other: NodeBox; sentence: string }[] = [];
  for (const e of graph.edges) {
    if (e.source !== nodeId && e.target !== nodeId) continue;
    const otherId = e.source === nodeId ? e.target : e.source;
    const other = boxById.get(otherId);
    if (!other) continue;
    const self = boxById.get(nodeId);
    if (!self) continue;
    const fromSelf = e.source === nodeId;
    const sentence = fromSelf
      ? relationSentence(e.role, self.label, other.label)
      : `${other.label} · ${e.label || ROLE_LABELS[e.role] || e.role} · ${self.label}`;
    out.push({ edge: e, other, sentence });
  }
  return out;
}

export function truncateLabel(s: string, n: number) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

export function roleEdgeClass(role: string) {
  return `kb-schematic__edge--${role.replace(/[^a-z0-9_]/gi, "_")}`;
}
