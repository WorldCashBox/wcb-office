"use client";

import { useEffect, useMemo, useRef, useState, WheelEvent, PointerEvent as ReactPointerEvent } from "react";
import { useRouter } from "next/navigation";
import { GraphData, ROLE_LABELS } from "@/lib/kb";
import {
  buildSchematicLayout,
  connectedSet,
  defaultFocusProjectId,
  edgeEndpoints,
  neighborLinks,
  orthoPath,
  roleEdgeClass,
  truncateLabel,
  type NodeBox,
} from "@/lib/kb-map-layout";

type Props = {
  graph: GraphData;
};

const ROLE_LEGEND = [
  "belongs_to",
  "board_project",
  "hosted_at",
  "dns_at",
  "registered_at",
  "uses",
  "account_of",
] as const;

export function KbMap({ graph }: Props) {
  const router = useRouter();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.95);
  const [pan, setPan] = useState({ x: 16, y: 16 });
  const [focusProjectId, setFocusProjectId] = useState<string | "all">(() =>
    defaultFocusProjectId(graph)
  );
  const [hoverId, setHoverId] = useState<string | null>(null);
  const drag = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  const projectOptions = useMemo(
    () =>
      graph.nodes
        .filter((n) => n.kind === "project")
        .slice()
        .sort((a, b) => a.label.localeCompare(b.label, "ru")),
    [graph.nodes]
  );

  const layout = useMemo(
    () => buildSchematicLayout(graph, focusProjectId),
    [graph, focusProjectId]
  );

  const isOverview = layout.mode === "overview";

  useEffect(() => {
    setPan({ x: 16, y: 16 });
    setScale(isOverview ? 0.9 : 0.95);
    setHoverId(null);
  }, [focusProjectId, isOverview]);

  const hot = useMemo(
    () => (hoverId ? connectedSet(hoverId, layout.edges) : null),
    [hoverId, layout.edges]
  );

  const panel = useMemo(() => {
    if (!hoverId) return null;
    const box = layout.boxById.get(hoverId);
    if (!box) return null;
    return {
      box,
      links: neighborLinks(hoverId, layout.edges, layout.boxById),
    };
  }, [hoverId, layout.boxById, layout.edges]);

  function setZoom(next: number) {
    setScale(Math.min(2.2, Math.max(0.35, next)));
  }

  function focusProject(pid: string) {
    setFocusProjectId(pid);
  }

  function onWheel(e: WheelEvent) {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    setZoom(scale + (e.deltaY > 0 ? -0.08 : 0.08));
  }

  function onPointerDown(e: ReactPointerEvent) {
    if ((e.target as HTMLElement).closest(".kb-schematic__node")) return;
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

  function onNodeActivate(box: NodeBox) {
    if (isOverview && box.kind === "project" && box.project_id) {
      focusProject(box.project_id);
      return;
    }
    router.push(box.href);
  }

  if (!graph.nodes.length) {
    return <p className="empty-hint">Карта пуста: добавьте проекты и связи.</p>;
  }

  return (
    <div className="kb-map">
      <div className="kb-map__toolbar">
        <div className="kb-map__legend" aria-label="Легенда узлов">
          <span className="kb-map__legend-item kb-map__legend-item--project">проект</span>
          {!isOverview ? (
            <span className="kb-map__legend-item kb-map__legend-item--resource">ресурс</span>
          ) : null}
          <span className="kb-map__legend-item kb-map__legend-item--counterparty">площадка</span>
        </div>
        <div className="kb-map__controls">
          <label className="kb-map__focus">
            <span className="visually-hidden">Проект на карте</span>
            <select
              value={focusProjectId}
              onChange={(e) => setFocusProjectId(e.target.value as string | "all")}
            >
              <option value="all">Обзор (все проекты)</option>
              {projectOptions.map((p) => (
                <option key={p.id} value={p.project_id || p.id.replace(/^project:/, "")}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          {!isOverview ? (
            <button type="button" className="btn" onClick={() => setFocusProjectId("all")}>
              К обзору
            </button>
          ) : null}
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

      {!isOverview ? (
        <div className="kb-map__role-legend" aria-label="Типы связей">
          {ROLE_LEGEND.map((role) => (
            <span key={role} className={`kb-map__role-item kb-map__role-item--${role}`}>
              {ROLE_LABELS[role] || role}
            </span>
          ))}
        </div>
      ) : (
        <p className="kb-map__legend-hint">
          Обзор: проекты и площадки без ресурсов. Клик по проекту открывает его стек на карте.
        </p>
      )}

      {!isOverview ? (
        <p className="kb-map__legend-hint">
          наведите на узел — путь связей; клик открывает карточку; перетащите фон; Ctrl/⌘ + колёсико
        </p>
      ) : null}

      <div className="kb-map__stage">
        <div
          ref={wrapRef}
          className={`kb-map__viewport${hot ? " is-focusing" : ""}`}
          onWheel={onWheel}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={() => {
            if (!drag.current) setHoverId(null);
          }}
        >
          <svg
            className="kb-map__svg kb-schematic"
            width={layout.width}
            height={layout.height}
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})`,
              transformOrigin: "0 0",
            }}
          >
            {layout.lanes.map((lane) => (
              <rect
                key={lane.projectId}
                className="kb-schematic__lane"
                x={lane.x}
                y={16}
                width={lane.width}
                height={Math.max(layout.height - 40, 120)}
                rx={6}
              />
            ))}

            {layout.edges.map((e) => {
              const ends = edgeEndpoints(layout.boxById, e);
              if (!ends) return null;
              const isHot = hot ? hot.has(e.id) : false;
              const isDim = Boolean(hot) && !isHot;
              return (
                <path
                  key={e.id}
                  d={orthoPath(ends.x1, ends.y1, ends.x2, ends.y2)}
                  className={`kb-schematic__edge ${roleEdgeClass(e.role)}${isHot ? " is-hot" : ""}${isDim ? " is-dim" : ""}`}
                  fill="none"
                />
              );
            })}

            {layout.boxes.map((box) => (
              <SchematicNode
                key={box.id}
                box={box}
                hot={Boolean(hot?.has(box.id))}
                dim={Boolean(hot) && !hot?.has(box.id)}
                onHover={setHoverId}
                onOpen={() => onNodeActivate(box)}
              />
            ))}
          </svg>
        </div>

        <aside className="kb-map__panel" aria-live="polite">
          {panel ? (
            <>
              <p className="kb-map__panel-kicker">
                {panel.box.kind === "project"
                  ? "проект"
                  : panel.box.kind === "board_project"
                    ? "проект на доске"
                    : panel.box.kind === "counterparty"
                      ? "площадка"
                      : "ресурс"}
                {panel.box.meta ? `, ${panel.box.meta}` : ""}
              </p>
              <h3 className="kb-map__panel-title">{panel.box.label}</h3>
              {panel.links.length === 0 ? (
                <p className="kb-map__panel-empty">Прямых связей на карте нет.</p>
              ) : (
                <ul className="kb-map__panel-list">
                  {panel.links.map(({ edge, sentence }) => (
                    <li key={edge.id}>
                      <span className={`kb-map__panel-role kb-map__panel-role--${edge.role}`}>
                        {edge.label || ROLE_LABELS[edge.role] || edge.role}
                      </span>
                      {sentence}
                    </li>
                  ))}
                </ul>
              )}
              <div className="kb-map__panel-actions">
                {isOverview && panel.box.kind === "project" && panel.box.project_id ? (
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={() => focusProject(panel.box.project_id!)}
                  >
                    Стек на карте
                  </button>
                ) : null}
                <button
                  type="button"
                  className={isOverview && panel.box.kind === "project" ? "btn" : "btn btn--primary"}
                  onClick={() => router.push(panel.box.href)}
                >
                  Открыть
                </button>
              </div>
            </>
          ) : (
            <p className="kb-map__panel-placeholder">
              {isOverview
                ? "Кликните проект, чтобы раскрыть стек. Наведение показывает связи с площадками."
                : "Наведите на узел, чтобы увидеть связи."}
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}

function SchematicNode({
  box,
  hot,
  dim,
  onHover,
  onOpen,
}: {
  box: NodeBox;
  hot: boolean;
  dim: boolean;
  onHover: (id: string | null) => void;
  onOpen: () => void;
}) {
  const maxChars = box.kind === "project" ? 18 : 16;

  return (
    <g
      className={`kb-schematic__node kb-schematic__node--${box.kind}${hot ? " is-hot" : ""}${dim ? " is-dim" : ""}`}
      transform={`translate(${box.x}, ${box.y})`}
      onMouseEnter={() => onHover(box.id)}
      onFocus={() => onHover(box.id)}
      onClick={onOpen}
      role="link"
      tabIndex={0}
      aria-label={box.meta ? `${box.label}, ${box.meta}` : box.label}
      onKeyDown={(ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          onOpen();
        }
      }}
    >
      <title>{box.meta ? `${box.label} (${box.meta})` : box.label}</title>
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
      <text
        textAnchor="middle"
        dominantBaseline="central"
        y={box.meta ? -5 : 0}
        className="kb-schematic__label"
      >
        {truncateLabel(box.label, maxChars)}
      </text>
      {box.meta ? (
        <text textAnchor="middle" dominantBaseline="central" y={10} className="kb-schematic__meta">
          {box.meta}
        </text>
      ) : null}
    </g>
  );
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

export function graphNodeId(kind: string, id: string) {
  return `${kind}:${id}`;
}
