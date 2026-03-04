/**
 * AgentDiagram — React Flow wrapper for MDX.
 *
 * Agents produce:
 *   <AgentDiagram
 *     nodes={[
 *       { id: "1", label: "User Input", type: "input" },
 *       { id: "2", label: "Validate" },
 *       { id: "3", label: "Process" },
 *       { id: "4", label: "Output", type: "output" },
 *     ]}
 *     edges={[
 *       { from: "1", to: "2" },
 *       { from: "2", to: "3" },
 *       { from: "3", to: "4" },
 *     ]}
 *     title="Request Pipeline"
 *     direction="TB"
 *   />
 */

import { useMemo, useCallback } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  type Node,
  type Edge,
  Position,
  useNodesState,
  useEdgesState,
} from "@xyflow/react";

interface SimpleNode {
  id: string;
  label: string;
  type?: "input" | "output" | "default";
  x?: number;
  y?: number;
}

interface SimpleEdge {
  from: string;
  to: string;
  label?: string;
  animated?: boolean;
}

interface AgentDiagramProps {
  nodes?: SimpleNode[];
  edges?: SimpleEdge[];
  title?: string;
  /** Layout direction: TB (top-bottom), LR (left-right) */
  direction?: "TB" | "LR";
  /** Height in pixels */
  height?: number;
}

const NODE_WIDTH = 160;
const NODE_HEIGHT = 40;
const SPACING_X = 200;
const SPACING_Y = 100;

/** Simple auto-layout: arranges nodes in a tree-like grid. */
function autoLayout(
  simpleNodes: SimpleNode[],
  simpleEdges: SimpleEdge[],
  direction: "TB" | "LR",
): Node[] {
  // Build adjacency
  const children = new Map<string, string[]>();
  const hasParent = new Set<string>();
  for (const e of simpleEdges) {
    const list = children.get(e.from) ?? [];
    list.push(e.to);
    children.set(e.from, list);
    hasParent.add(e.to);
  }

  // Find roots (no incoming edges)
  const roots = simpleNodes
    .map((n) => n.id)
    .filter((id) => !hasParent.has(id));
  if (roots.length === 0 && simpleNodes.length > 0) roots.push(simpleNodes[0].id);

  // BFS to assign levels
  const level = new Map<string, number>();
  const queue = [...roots];
  roots.forEach((r) => level.set(r, 0));
  while (queue.length) {
    const current = queue.shift()!;
    const currentLevel = level.get(current)!;
    for (const child of children.get(current) ?? []) {
      if (!level.has(child)) {
        level.set(child, currentLevel + 1);
        queue.push(child);
      }
    }
  }

  // Assign remaining (disconnected) nodes
  let maxLevel = Math.max(0, ...level.values());
  for (const n of simpleNodes) {
    if (!level.has(n.id)) {
      level.set(n.id, ++maxLevel);
    }
  }

  // Group by level
  const groups = new Map<number, string[]>();
  for (const [id, lvl] of level) {
    const g = groups.get(lvl) ?? [];
    g.push(id);
    groups.set(lvl, g);
  }

  // Position nodes
  const nodeMap = new Map(simpleNodes.map((n) => [n.id, n]));
  return simpleNodes.map((sn) => {
    const lvl = level.get(sn.id) ?? 0;
    const siblings = groups.get(lvl) ?? [];
    const idx = siblings.indexOf(sn.id);
    const offset = (idx - (siblings.length - 1) / 2);

    // Use explicit positions if provided, otherwise auto-layout
    const x = sn.x ?? (direction === "TB" ? offset * SPACING_X : lvl * SPACING_X);
    const y = sn.y ?? (direction === "TB" ? lvl * SPACING_Y : offset * SPACING_Y);

    const sourcePos = direction === "TB" ? Position.Bottom : Position.Right;
    const targetPos = direction === "TB" ? Position.Top : Position.Left;

    return {
      id: sn.id,
      type: sn.type ?? "default",
      position: { x, y },
      data: { label: sn.label },
      sourcePosition: sourcePos,
      targetPosition: targetPos,
      style: {
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        background: "#1e1e32",
        border: "1px solid #2a2a45",
        borderRadius: 8,
        color: "#e8e8f0",
        fontSize: 12,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      },
    } satisfies Node;
  });
}

function toFlowEdges(simpleEdges: SimpleEdge[]): Edge[] {
  return simpleEdges.map((e, i) => ({
    id: `e-${e.from}-${e.to}-${i}`,
    source: e.from,
    target: e.to,
    label: e.label,
    animated: e.animated ?? false,
    style: { stroke: "#6366f1", strokeWidth: 1.5 },
    labelStyle: { fill: "#9090a8", fontSize: 10 },
  }));
}

export function AgentDiagram({
  nodes: simpleNodes,
  edges: simpleEdges,
  title,
  direction = "TB",
  height = 400,
}: AgentDiagramProps) {
  const initialNodes = useMemo(
    () => autoLayout(simpleNodes ?? [], simpleEdges ?? [], direction),
    [simpleNodes, simpleEdges, direction],
  );
  const initialEdges = useMemo(
    () => toFlowEdges(simpleEdges ?? []),
    [simpleEdges],
  );

  const [nodes, , onNodesChange] = useNodesState(initialNodes);
  const [edges, , onEdgesChange] = useEdgesState(initialEdges);

  if (!simpleNodes || simpleNodes.length === 0) {
    return (
      <div className="flex items-center justify-center rounded border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-6">
        <p className="text-xs text-[var(--color-text-muted)]">
          No diagram data provided
        </p>
      </div>
    );
  }

  return (
    <div className="my-3 overflow-hidden rounded-lg border border-[var(--color-border)]">
      {title && (
        <div className="border-b border-[var(--color-border)] bg-[var(--color-bg-secondary)] px-4 py-2">
          <h4 className="text-sm font-medium text-[var(--color-text-primary)]">
            {title}
          </h4>
        </div>
      )}
      <div style={{ height }} className="bg-[var(--color-bg-primary)]">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          fitView
          fitViewOptions={{ padding: 0.3 }}
          proOptions={{ hideAttribution: true }}
          nodesDraggable
          nodesConnectable={false}
          minZoom={0.3}
          maxZoom={2}
        >
          <Background color="#2a2a45" gap={20} size={1} />
          <Controls
            showInteractive={false}
            style={{
              background: "#161625",
              border: "1px solid #2a2a45",
              borderRadius: 6,
            }}
          />
          <MiniMap
            nodeColor="#6366f1"
            maskColor="rgba(15, 15, 26, 0.7)"
            style={{
              background: "#161625",
              border: "1px solid #2a2a45",
              borderRadius: 6,
            }}
          />
        </ReactFlow>
      </div>
    </div>
  );
}
