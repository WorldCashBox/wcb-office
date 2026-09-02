import { GraphData, GraphEdge, GraphNode, ROLE_LABELS, relationSentence } from "@/lib/kb";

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
  meta?: string;
};

export type Lane = {
  projectId: string;
  x: number;
  width: number;
  label: string;
};

export type LayoutResult = {
  mode: "overview" | "detail";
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
const OVERVIEW_GAP_X = 28;
const OVERVIEW_GAP_Y = 28;
const OVERVIEW_COLS = 3;

/** Orthogonal path between node centers (HVH or simple V/H). */
export function orthoPath(ax: number, ay: number, bx: number, by: number): string {
  const dx = Math.abs(bx - ax);
  const dy = Math.abs(by - ay);
  if (dx < 2) return `M ${ax} ${ay} L ${bx} ${by}`;
  if (dy < 2) return `M ${ax} ${ay} L ${bx} ${by}`;
  if (dx > dy * 1.2) {
    const mx = Math.round((ax + bx) / 2);
    return `M ${ax} ${ay} L ${mx} ${ay} L ${mx} ${by} L ${bx} ${by}`;
  }
  const my = Math.round((ay + by) / 2);
  return `M ${ax} ${ay} L ${ax} ${my} L ${bx} ${my} L ${bx} ${by}`;
}

function finishLayout(
  mode: LayoutResult["mode"],
  boxes: NodeBox[],
  edges: GraphEdge[],
  lanes: Lane[]
): LayoutResult {
  const boxById = new Map(boxes.map((b) => [b.id, b]));
  let maxX = PAD;
  let maxY = PAD;
  for (const b of boxes) {
    maxX = Math.max(maxX, b.x + b.w / 2 + PAD);
    maxY = Math.max(maxY, b.y + b.h / 2 + PAD);
  }
  for (const lane of lanes) {
    maxX = Math.max(maxX, lane.x + lane.width + PAD);
  }
  return {
    mode,
    boxes,
    boxById,
    edges,
    lanes,
    width: Math.max(maxX, 560),
    height: Math.max(maxY, 320),
  };
}

/** Project → counterparty aggregates (skip resource spaghetti). */
function projectCpAggregates(graph: GraphData): {
  edges: GraphEdge[];
  linkedCpIds: Set<string>;
  resourceCountByProject: Map<string, number>;
} {
  const resourceById = new Map(
    graph.nodes.filter((n) => n.kind === "resource").map((n) => [n.id, n])
  );
  const resourceCountByProject = new Map<string, number>();
  for (const r of resourceById.values()) {
    if (!r.project_id) continue;
    resourceCountByProject.set(r.project_id, (resourceCountByProject.get(r.project_id) || 0) + 1);
  }

  type Agg = { roles: Map<string, number>; total: number };
  const agg = new Map<string, Agg>();
  const linkedCpIds = new Set<string>();

  for (const e of graph.edges) {
    if (e.role === "belongs_to") continue;
    let resId: string | null = null;
    let cpId: string | null = null;
    if (e.source.startsWith("resource:") && e.target.startsWith("counterparty:")) {
      resId = e.source;
      cpId = e.target;
    } else if (e.target.startsWith("resource:") && e.source.startsWith("counterparty:")) {
      resId = e.target;
      cpId = e.source;
    }
    if (!resId || !cpId) continue;
    const res = resourceById.get(resId);
    if (!res?.project_id) continue;
    const projectNodeId = `project:${res.project_id}`;
    const key = `${projectNodeId}::${cpId}`;
    const bucket = agg.get(key) || { roles: new Map(), total: 0 };
    bucket.total += 1;
    bucket.roles.set(e.role, (bucket.roles.get(e.role) || 0) + 1);
    agg.set(key, bucket);
    linkedCpIds.add(cpId);
  }

  const edges: GraphEdge[] = [];
  for (const [key, bucket] of agg) {
    const [projectNodeId, cpId] = key.split("::");
    let topRole = "uses";
    let topCount = 0;
    for (const [role, count] of bucket.roles) {
      if (count > topCount) {
        topRole = role;
        topCount = count;
      }
    }
    edges.push({
      id: `overview:${projectNodeId}:${cpId}`,
      source: projectNodeId,
      target: cpId,
      role: topRole,
      label: bucket.total > 1 ? `${bucket.total} связи` : ROLE_LABELS[topRole] || topRole,
    });
  }

  return { edges, linkedCpIds, resourceCountByProject };
}

function buildOverviewLayout(graph: GraphData): LayoutResult {
  const projects = graph.nodes
    .filter((n) => n.kind === "project")
    .slice()
    .sort((a, b) => a.label.localeCompare(b.label, "ru"));
  const counterparties = graph.nodes.filter((n) => n.kind === "counterparty");
  const { edges, linkedCpIds, resourceCountByProject } = projectCpAggregates(graph);

  const boxes: NodeBox[] = [];
  const cols = Math.min(OVERVIEW_COLS, Math.max(projects.length, 1));
  const cellW = PROJ_W + OVERVIEW_GAP_X;
  const cellH = PROJ_H + 22 + OVERVIEW_GAP_Y;

  projects.forEach((p, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const pid = p.id.replace(/^project:/, "");
    const count = resourceCountByProject.get(pid) || 0;
    const meta = count ? `${count} рес.` : undefined;
    const h = meta ? PROJ_H + 12 : PROJ_H;
    boxes.push({
      id: p.id,
      kind: "project",
      x: PAD + col * cellW + PROJ_W / 2,
      y: PAD + row * cellH + h / 2,
      w: PROJ_W,
      h,
      label: p.label,
      href: p.href,
      project_id: pid,
      meta,
    });
  });

  const gridBottom =
    PAD + Math.ceil(Math.max(projects.length, 1) / cols) * cellH;
  const gridRight = PAD + cols * cellW;
  const cpColX = gridRight + 48 + CP_W / 2;
  const visibleCps = counterparties
    .filter((c) => linkedCpIds.has(c.id))
    .slice()
    .sort((a, b) => a.label.localeCompare(b.label, "ru"));

  visibleCps.forEach((c, i) => {
    boxes.push({
      id: c.id,
      kind: "counterparty",
      x: cpColX,
      y: PAD + CP_H / 2 + i * (CP_H + CP_GAP),
      w: CP_W,
      h: CP_H,
      label: c.label,
      href: c.href,
    });
  });

  const projectIds = new Set(projects.map((p) => p.id));
  const cpIds = new Set(visibleCps.map((c) => c.id));
  const visibleEdges = edges.filter((e) => projectIds.has(e.source) && cpIds.has(e.target));

  return finishLayout("overview", boxes, visibleEdges, []);
}

function buildDetailLayout(graph: GraphData, focusProjectId: string): LayoutResult {
  const projects = graph.nodes
    .filter((n) => n.kind === "project")
    .slice()
    .sort((a, b) => a.label.localeCompare(b.label, "ru"));
  const resources = graph.nodes.filter((n) => n.kind === "resource");
  const counterparties = graph.nodes.filter((n) => n.kind === "counterparty");

  const visibleProjects = projects.filter(
    (p) => p.id === `project:${focusProjectId}` || p.project_id === focusProjectId
  );
  const visibleProjectIds = new Set(visibleProjects.map((p) => p.id.replace(/^project:/, "")));
  const visibleResources = resources.filter(
    (r) => r.project_id && visibleProjectIds.has(r.project_id)
  );
  const visibleResourceIds = new Set(visibleResources.map((r) => r.id));

  const boxes: NodeBox[] = [];
  const lanes: Lane[] = [];
  let maxLaneBottom = PAD;

  visibleProjects.forEach((p, pi) => {
    const laneX = PAD + pi * (LANE_W + LANE_GAP);
    const pid = p.id.replace(/^project:/, "");
    lanes.push({ projectId: pid, x: laneX, width: LANE_W, label: p.label });

    const cx = laneX + LANE_W / 2;

    const linkedBoard = graph.nodes
      .filter(
        (n) =>
          n.kind === "board_project" &&
          graph.edges.some(
            (e) => e.role === "board_project" && e.source === p.id && e.target === n.id
          )
      )
      .slice()
      .sort((a, b) => a.label.localeCompare(b.label, "ru"));

    linkedBoard.forEach((bp, bi) => {
      const by = PAD + STACK_TOP + bi * (PROJ_H + 10) + PROJ_H / 2;
      boxes.push({
        id: bp.id,
        kind: "board_project",
        x: cx,
        y: by,
        w: PROJ_W,
        h: PROJ_H,
        label: bp.label,
        href: bp.href,
        meta: "доска",
      });
    });

    const boardBlock = linkedBoard.length ? linkedBoard.length * (PROJ_H + 10) + 16 : 0;
    const py = PAD + STACK_TOP + boardBlock + PROJ_H / 2;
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
      const ry =
        PAD + STACK_TOP + boardBlock + PROJ_H + 28 + ri * (RES_H + RES_GAP) + RES_H / 2;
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

  const linkedCpIds = new Set<string>();
  for (const e of graph.edges) {
    if (e.role === "belongs_to") continue;
    const srcRes = e.source.startsWith("resource:") && visibleResourceIds.has(e.source);
    const tgtRes = e.target.startsWith("resource:") && visibleResourceIds.has(e.target);
    if (srcRes && e.target.startsWith("counterparty:")) linkedCpIds.add(e.target);
    if (tgtRes && e.source.startsWith("counterparty:")) linkedCpIds.add(e.source);
  }

  const visibleCps = counterparties.filter((c) => linkedCpIds.has(c.id));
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

  const visibleNodeIds = new Set(boxes.map((b) => b.id));
  const edges = graph.edges.filter(
    (e) => visibleNodeIds.has(e.source) && visibleNodeIds.has(e.target)
  );

  return finishLayout("detail", boxes, edges, lanes);
}

export function buildSchematicLayout(
  graph: GraphData,
  focusProjectId: string | "all"
): LayoutResult {
  if (focusProjectId === "all") return buildOverviewLayout(graph);
  return buildDetailLayout(graph, focusProjectId);
}

export function edgeEndpoints(
  boxById: Map<string, NodeBox>,
  edge: GraphEdge
): { x1: number; y1: number; x2: number; y2: number } | null {
  const a = boxById.get(edge.source);
  const b = boxById.get(edge.target);
  if (!a || !b) return null;

  let x1 = a.x;
  let y1 = a.y;
  let x2 = b.x;
  let y2 = b.y;

  if (edge.role === "belongs_to") {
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

  if (edge.role === "board_project") {
    if (a.kind === "project" && b.kind === "board_project") {
      y1 = a.y - a.h / 2;
      y2 = b.y + b.h / 2;
      x1 = a.x;
      x2 = b.x;
    } else if (b.kind === "project" && a.kind === "board_project") {
      y1 = a.y + a.h / 2;
      y2 = b.y - b.h / 2;
      x1 = a.x;
      x2 = b.x;
    }
    return { x1, y1, x2, y2 };
  }

  if (a.kind === "counterparty" || b.kind === "counterparty") {
    if (a.x <= b.x) {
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
  edges: GraphEdge[],
  boxById: Map<string, NodeBox>
): { edge: GraphEdge; other: NodeBox; sentence: string }[] {
  const out: { edge: GraphEdge; other: NodeBox; sentence: string }[] = [];
  for (const e of edges) {
    if (e.source !== nodeId && e.target !== nodeId) continue;
    const otherId = e.source === nodeId ? e.target : e.source;
    const other = boxById.get(otherId);
    const self = boxById.get(nodeId);
    if (!other || !self) continue;
    const fromSelf = e.source === nodeId;
    const sentence = e.id.startsWith("overview:")
      ? `${self.label} ↔ ${other.label} (${e.label})`
      : fromSelf
        ? relationSentence(e.role, self.label, other.label)
        : `${other.label} (${e.label || ROLE_LABELS[e.role] || e.role}) → ${self.label}`;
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

export function defaultFocusProjectId(graph: GraphData): string | "all" {
  const projects = graph.nodes
    .filter((n) => n.kind === "project")
    .slice()
    .sort((a, b) => a.label.localeCompare(b.label, "ru"));
  if (!projects.length) return "all";
  return projects[0].project_id || projects[0].id.replace(/^project:/, "");
}
