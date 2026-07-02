/**
 * AgentDiagram — react-diagrams wrapper for MDX.
 *
 * Layout uses the bricks two-phase approach:
 *   Phase 1: Place nodes on a generous fixed grid using topological ranks.
 *   Phase 2: After DOM render, measure actual node sizes, resolve
 *            collisions, then zoomToFit the canvas to the viewport.
 */

import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { computeLayout, computeFieldPorts, parseEdgeRef } from "./diagram/layout";
import "./diagram/AgentDiagram.css";
import { toPng } from "html-to-image";

// --- Types (what models write in MDX) ---

interface DiagramNode {
  id: string;
  label: string;
  type?: "input" | "output" | "default";
  description?: string;
  attributes?: Record<string, string>;
  /** Agents sometimes nest edges inside nodes — extracted at runtime. */
  edges?: DiagramEdge[];
}

interface DiagramEdge {
  from: string;
  to: string;
  label?: string;
  animated?: boolean;
}

type SpacingPreset = "auto" | "compact" | "normal" | "relaxed";

interface AgentDiagramProps {
  nodes?: DiagramNode[];
  edges?: DiagramEdge[];
  title?: string;
  direction?: "TB" | "LR";
  spacing?: SpacingPreset;
  height?: number;
}

// --- Layout constants (generous grid — zoomToFit handles the rest) ---

/** Spacing along the primary axis between generations. */
const LEVEL_STEP: Record<Exclude<SpacingPreset, "auto">, number> = {
  compact: 350,
  normal: 400,
  relaxed: 500,
};

/** Spacing along the cross axis between siblings in the same generation. */
const CROSS_STEP: Record<Exclude<SpacingPreset, "auto">, number> = {
  compact: 180,
  normal: 220,
  relaxed: 280,
};

/** Gap used during post-render collision avoidance. */
const COLLISION_GAP = 40;

function resolveLevelStep(spacing: SpacingPreset, hasRichNodes: boolean): number {
  if (spacing !== "auto") return LEVEL_STEP[spacing];
  return hasRichNodes ? 400 : 300;
}

function resolveCrossStep(spacing: SpacingPreset, hasRichNodes: boolean): number {
  if (spacing !== "auto") return CROSS_STEP[spacing];
  return hasRichNodes ? 220 : 160;
}

// --- Lazy-loaded canvas ---

interface CanvasProps {
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  direction: "TB" | "LR";
  spacing: SpacingPreset;
  layoutMap: Map<string, { xRank: number; yRank: number }>;
  fieldPorts: Map<string, Map<string, "in" | "out" | "both">>;
  title?: string;
}

function DiagramCanvas({
  nodes,
  edges,
  direction,
  spacing,
  layoutMap,
  fieldPorts,
  title,
}: CanvasProps) {
  const [engine, setEngine] = useState<any>(null);
  const [model, setModel] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const engineRef = useRef<any>(null);

  const hasRichNodes = nodes.some((n) => n.description || n.attributes);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const [
          { default: createEngine, DiagramModel },
          { DiagramNodeModel },
          { DiagramNodeFactory },
          { DiagramLinkModel },
          { DiagramLinkFactory },
        ] = await Promise.all([
          import("@projectstorm/react-diagrams"),
          import("./diagram/DiagramNodeModel"),
          import("./diagram/DiagramNodeFactory"),
          import("./diagram/DiagramLinkModel"),
          import("./diagram/DiagramLinkFactory"),
        ]);

        if (cancelled) return;

        const eng = createEngine({ registerDefaultDeleteItemsAction: false });
        eng.getNodeFactories().registerFactory(new DiagramNodeFactory());
        eng.getLinkFactories().registerFactory(new DiagramLinkFactory());

        const mdl = new DiagramModel();

        // --- Phase 1: Place nodes on generous fixed grid ---
        const levelStep = resolveLevelStep(spacing, hasRichNodes);
        const crossStep = resolveCrossStep(spacing, hasRichNodes);
        const BASE = 50;

        // Group by generation to compute sibling offsets
        const generations = new Map<number, string[]>();
        for (const n of nodes) {
          const rank = layoutMap.get(n.id)?.xRank ?? 0;
          const g = generations.get(rank) ?? [];
          g.push(n.id);
          generations.set(rank, g);
        }

        const nodeModels = new Map<string, InstanceType<typeof DiagramNodeModel>>();
        for (const sn of nodes) {
          const layout = layoutMap.get(sn.id);
          const xRank = layout?.xRank ?? 0;
          const yRank = layout?.yRank ?? 0;
          const siblings = generations.get(xRank)?.length ?? 1;
          const offset = yRank - (siblings - 1) / 2;

          let x: number, y: number;
          if (direction === "TB") {
            x = BASE + offset * crossStep;
            y = BASE + xRank * levelStep;
          } else {
            x = BASE + xRank * levelStep;
            y = BASE + offset * crossStep;
          }

          const nodeModel = new DiagramNodeModel({
            id: sn.id,
            label: sn.label,
            type: sn.type,
            description: sn.description,
            attributes: sn.attributes,
            fieldPorts: fieldPorts.get(sn.id),
          });
          nodeModel.setPosition(x, y);
          nodeModels.set(sn.id, nodeModel);
          mdl.addNode(nodeModel);
        }

        // Create links
        for (const edge of edges) {
          const fromRef = parseEdgeRef(edge.from);
          const toRef = parseEdgeRef(edge.to);

          const sourceNode = nodeModels.get(fromRef.nodeId);
          const targetNode = nodeModels.get(toRef.nodeId);
          if (!sourceNode || !targetNode) continue;

          const sourcePort = fromRef.attribute
            ? sourceNode.getOrCreateFieldPort(fromRef.attribute, "out")
            : sourceNode.getPort("out");
          const targetPort = toRef.attribute
            ? targetNode.getOrCreateFieldPort(toRef.attribute, "in")
            : targetNode.getPort("in");
          if (!sourcePort || !targetPort) continue;

          const link = new DiagramLinkModel({ label: edge.label, animated: edge.animated });
          link.setSourcePort(sourcePort);
          link.setTargetPort(targetPort);
          mdl.addLink(link);
        }

        // Lock during initial layout — unlocked after Phase 2 zoomToFit
        mdl.setLocked(true);
        eng.setModel(mdl);

        if (!cancelled) {
          engineRef.current = eng;
          setModel(mdl);
          setEngine(eng);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    })();

    return () => { cancelled = true; };
  }, [nodes, edges, direction, spacing, layoutMap, fieldPorts]);

  // --- Phase 2: fit to viewport then unlock for user interaction ---
  useEffect(() => {
    if (!engine || !model) return;

    const timer = setTimeout(() => {
      const nodeArr = Object.values(model.getNodes()) as any[];
      if (nodeArr.length === 0) return;

      // Compute bounding box from node positions.
      // At this point zoom is 100%, so getBoundingClientRect gives true pixel sizes.
      const currentZoom = model.getZoomLevel() / 100;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

      for (const node of nodeArr) {
        const pos = node.getPosition();
        const el = document.querySelector(`[data-nodeid="${node.getID()}"]`);
        const w = el ? el.getBoundingClientRect().width / currentZoom : 250;
        const h = el ? el.getBoundingClientRect().height / currentZoom : 150;
        minX = Math.min(minX, pos.x);
        minY = Math.min(minY, pos.y);
        maxX = Math.max(maxX, pos.x + w);
        maxY = Math.max(maxY, pos.y + h);
      }

      const PAD = 30;
      const contentW = maxX - minX + PAD * 2;
      const contentH = maxY - minY + PAD * 2;

      const canvas = engine.getCanvas();
      if (!canvas) return;
      const viewW = canvas.clientWidth;
      const viewH = canvas.clientHeight;

      // Zoom: fit content into viewport, never zoom above 100%
      const zoomPct = Math.min(viewW / contentW, viewH / contentH, 1) * 100;
      const z = zoomPct / 100;

      // Offset: translate so the content bounding box is centered in the viewport.
      // Canvas renders at: screenX = pos.x * z + offsetX
      // We want the content center at the viewport center.
      const contentCenterX = (minX + maxX) / 2;
      const contentCenterY = (minY + maxY) / 2;
      const offsetX = viewW / 2 - contentCenterX * z;
      const offsetY = viewH / 2 - contentCenterY * z;

      model.setZoomLevel(zoomPct);
      model.setOffset(offsetX, offsetY);
      engine.repaintCanvas();

      // Unlock so users can drag nodes and pan/zoom
      model.setLocked(false);
      // Lock ports so users can't accidentally create new links
      for (const node of nodeArr) {
        for (const port of Object.values(node.getPorts()) as any[]) {
          port.setLocked(true);
        }
      }
      engine.repaintCanvas();
    }, 250);

    return () => clearTimeout(timer);
  }, [engine, model]);

  if (error) {
    return (
      <div className="flex items-center justify-center h-full">
        <p className="text-xs text-red-400">Diagram error: {error}</p>
      </div>
    );
  }

  if (!engine) {
    return (
      <div className="flex items-center justify-center h-full">
        <p className="text-xs text-[var(--content-fg-muted)]">Loading diagram...</p>
      </div>
    );
  }

  return <CanvasWidgetWrapper engine={engine} title={title ?? "diagram"} />;
}

function CanvasWidgetWrapper({ engine, title }: { engine: any; title?: string }) {
  const [Widget, setWidget] = useState<any>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    import("@projectstorm/react-canvas-core").then((mod) => {
      setWidget(() => mod.CanvasWidget);
    });
  }, []);

  const handleSave = useCallback(async () => {
    const el = containerRef.current;
    if (!el || saving) return;
    setSaving(true);
    try {
      const dataUrl = await toPng(el, {
        backgroundColor: "#0f0f1a",
        pixelRatio: 2,
      });
      const link = document.createElement("a");
      link.download = `${(title ?? "diagram").replace(/[^a-zA-Z0-9-_ ]/g, "").trim().replace(/\s+/g, "-")}.png`;
      link.href = dataUrl;
      link.click();
    } catch (err) {
      console.error("Failed to export diagram:", err);
    } finally {
      setSaving(false);
    }
  }, [title, saving]);

  if (!Widget) return null;

  return (
    <div ref={containerRef} style={{ position: "relative", height: "100%" }}>
      <Widget engine={engine} className="agent-diagram-canvas" />
      <button
        type="button"
        onClick={handleSave}
        disabled={saving}
        title="Save as PNG"
        style={{
          position: "absolute",
          top: 8,
          right: 8,
          zIndex: 20,
          display: "flex",
          alignItems: "center",
          gap: 4,
          padding: "4px 10px",
          fontSize: 11,
          fontWeight: 500,
          color: "rgba(255,255,255,0.7)",
          background: "rgba(30,30,50,0.85)",
          border: "1px solid rgba(255,255,255,0.12)",
          borderRadius: 6,
          cursor: saving ? "wait" : "pointer",
          opacity: saving ? 0.5 : 1,
          backdropFilter: "blur(8px)",
          transition: "opacity 0.15s, background 0.15s",
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.background = "rgba(50,50,80,0.9)";
          e.currentTarget.style.color = "rgba(255,255,255,0.95)";
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.background = "rgba(30,30,50,0.85)";
          e.currentTarget.style.color = "rgba(255,255,255,0.7)";
        }}
      >
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M14 10v3a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-3" />
          <polyline points="8 10 8 2" />
          <polyline points="5 7 8 10 11 7" />
        </svg>
        {saving ? "Saving…" : "Save as PNG"}
      </button>
    </div>
  );
}

// --- Main Component ---

export function AgentDiagram({
  nodes: inputNodes,
  edges: inputEdges,
  title,
  direction: directionProp,
  spacing = "auto",
  height,
}: AgentDiagramProps) {
  // Stable content signature — MDX re-renders pass new array literals each time
  // even when content is unchanged. Memoizing against a content hash keeps the
  // diagram engine stable so user drag/pan/zoom isn't reset on every parent render.
  const contentKey = JSON.stringify({
    nodes: inputNodes ?? [],
    edges: inputEdges ?? [],
  });

  const { simpleNodes, simpleEdges, layoutMap, fieldPorts } = useMemo(() => {
    const hoistedEdges: DiagramEdge[] = [];
    const sNodes = (inputNodes ?? []).map(({ edges: nodeEdges, attributes, ...rest }) => {
      if (nodeEdges) hoistedEdges.push(...nodeEdges);
      // Coerce attribute values to strings (agents sometimes pass booleans/numbers)
      const safeAttrs = attributes
        ? Object.fromEntries(Object.entries(attributes).map(([k, v]) => [k, String(v)]))
        : undefined;
      return { ...rest, attributes: safeAttrs };
    });
    const sEdges = [...(inputEdges ?? []), ...hoistedEdges];
    const layout = computeLayout(sNodes.map((n) => n.id), sEdges);
    return {
      simpleNodes: sNodes,
      simpleEdges: sEdges,
      layoutMap: new Map(layout.map((l) => [l.id, l])),
      fieldPorts: computeFieldPorts(sEdges),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentKey]);

  // Always auto-detect direction from graph shape. Agents frequently
  // specify direction="TB" for pipelines because they copy from examples —
  // the graph structure is a better signal than the agent's choice.
  const direction = useMemo(() => {
    const maxXRank = Math.max(0, ...Array.from(layoutMap.values()).map((l) => l.xRank));
    const genCounts = new Map<number, number>();
    for (const l of layoutMap.values()) {
      genCounts.set(l.xRank, (genCounts.get(l.xRank) ?? 0) + 1);
    }
    const maxSiblings = Math.max(1, ...genCounts.values());
    const autoDir = maxXRank + 1 >= maxSiblings ? "LR" : "TB";
    // Only respect the agent's explicit direction if it agrees with the
    // graph structure, or if the graph is ambiguous (square-ish).
    if (directionProp && (directionProp === autoDir || maxXRank + 1 === maxSiblings)) {
      return directionProp;
    }
    return autoDir;
  }, [directionProp, layoutMap]);

  // Dynamic height: scale to graph complexity, clamped to reasonable bounds.
  const effectiveHeight = useMemo(() => {
    if (height) return height;
    const maxYRank = Math.max(0, ...Array.from(layoutMap.values()).map((l) => l.yRank));
    const maxXRank = Math.max(0, ...Array.from(layoutMap.values()).map((l) => l.xRank));
    const hasRich = simpleNodes.some((n) => n.description || n.attributes);
    const nodeSize = hasRich ? 180 : 60;
    // For LR: height depends on max siblings (yRank), for TB: height depends on generations
    const raw = direction === "LR"
      ? (maxYRank + 1) * (nodeSize + COLLISION_GAP) + 120
      : (maxXRank + 1) * (nodeSize + COLLISION_GAP) + 120;
    return Math.min(900, Math.max(350, raw));
  }, [height, layoutMap, direction, simpleNodes]);

  if (simpleNodes.length === 0) {
    return (
      <div className="flex items-center justify-center rounded border border-[var(--content-surface-border)] bg-[var(--content-surface)] p-6">
        <p className="text-xs text-[var(--content-fg-muted)]">
          No diagram data provided
        </p>
      </div>
    );
  }

  return (
    <div className="my-3 overflow-hidden rounded-lg border border-[var(--content-surface-border)]">
      {title && (
        <div className="border-b border-[var(--content-surface-border)] bg-[var(--content-surface)] px-4 py-2">
          <h4 className="text-sm font-medium text-[var(--content-fg)]">
            {title}
          </h4>
        </div>
      )}
      <div style={{ height: effectiveHeight }} className="bg-[var(--content-bg)]">
        <DiagramCanvas
          nodes={simpleNodes}
          edges={simpleEdges}
          direction={direction}
          spacing={spacing}
          layoutMap={layoutMap}
          fieldPorts={fieldPorts}
          title={title}
        />
      </div>
    </div>
  );
}
