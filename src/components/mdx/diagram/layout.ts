/**
 * Graph layout algorithm for AgentDiagram.
 *
 * Two-pass layout inspired by Sugiyama-style layered graph drawing:
 *
 *   Pass 1 — X-rank (primary axis): longest-path generation via Kahn's
 *            algorithm. Ensures every node appears after ALL its dependencies.
 *
 *   Pass 2 — Y-rank (cross axis): connectivity-aware positioning.
 *            Uses median of connected neighbours to minimize edge crossings,
 *            then packs siblings within each generation to avoid gaps.
 *
 * The result is integer ranks only — pixel positioning happens in
 * AgentDiagram.tsx using DOM measurement and collision avoidance.
 */

export interface LayoutNode {
  id: string;
  xRank: number;
  yRank: number;
}

interface ParsedEdgeRef {
  nodeId: string;
  attribute?: string;
}

/** Parse "nodeId" or "nodeId.attribute" */
export function parseEdgeRef(ref: string): ParsedEdgeRef {
  const dot = ref.indexOf(".");
  if (dot === -1) return { nodeId: ref };
  return { nodeId: ref.slice(0, dot), attribute: ref.slice(dot + 1) };
}

/**
 * Compute layout ranks.
 *
 * X-rank: topological generation (longest path from sources).
 * Y-rank: median-of-neighbours heuristic for crossing minimization.
 */
export function computeLayout(
  nodeIds: string[],
  edges: { from: string; to: string }[],
): LayoutNode[] {
  // ── Extract node-level edges ─────────────────────────────────────
  const nodeEdges: { from: string; to: string }[] = [];
  for (const e of edges) {
    const fromRef = parseEdgeRef(e.from);
    const toRef = parseEdgeRef(e.to);
    if (fromRef.nodeId !== toRef.nodeId) {
      nodeEdges.push({ from: fromRef.nodeId, to: toRef.nodeId });
    }
  }

  const nodeSet = new Set(nodeIds);

  // ── Build adjacency ──────────────────────────────────────────────
  const outgoing = new Map<string, Set<string>>();
  const incoming = new Map<string, Set<string>>();
  const inDegree = new Map<string, number>();

  for (const id of nodeSet) {
    outgoing.set(id, new Set());
    incoming.set(id, new Set());
    inDegree.set(id, 0);
  }
  for (const e of nodeEdges) {
    if (!nodeSet.has(e.from) || !nodeSet.has(e.to)) continue;
    const outs = outgoing.get(e.from)!;
    if (!outs.has(e.to)) {
      outs.add(e.to);
      incoming.get(e.to)!.add(e.from);
      inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
    }
  }

  // ── Pass 1: X-rank via Kahn's longest-path ───────────────────────
  const generation = new Map<string, number>();
  let queue: string[] = [];

  for (const [id, deg] of inDegree) {
    if (deg === 0) {
      queue.push(id);
      generation.set(id, 0);
    }
  }

  if (queue.length === 0 && nodeSet.size > 0) {
    const first = nodeIds[0];
    queue.push(first);
    generation.set(first, 0);
    inDegree.set(first, 0);
  }

  const processed = new Set<string>();
  while (queue.length > 0) {
    const nextQueue: string[] = [];
    for (const current of queue) {
      if (processed.has(current)) continue;
      processed.add(current);
      const currentGen = generation.get(current)!;

      for (const dep of outgoing.get(current) ?? []) {
        const newGen = currentGen + 1;
        const existing = generation.get(dep);
        if (existing === undefined || newGen > existing) {
          generation.set(dep, newGen);
        }
        const newDeg = (inDegree.get(dep) ?? 1) - 1;
        inDegree.set(dep, newDeg);
        if (newDeg <= 0 && !processed.has(dep)) {
          nextQueue.push(dep);
        }
      }
    }
    queue = nextQueue;
  }

  // Handle disconnected/cyclic nodes
  let maxGen = Math.max(0, ...generation.values());
  for (const id of nodeIds) {
    if (!generation.has(id)) {
      generation.set(id, ++maxGen);
    }
  }

  // ── Pass 2: Y-rank via median heuristic ──────────────────────────
  // Group nodes by generation
  const genGroups = new Map<number, string[]>();
  for (const id of nodeIds) {
    const gen = generation.get(id) ?? 0;
    const g = genGroups.get(gen) ?? [];
    g.push(id);
    genGroups.set(gen, g);
  }

  const maxXRank = Math.max(0, ...generation.values());

  // Initial Y: simple sequential assignment within each generation
  const yPos = new Map<string, number>();
  for (const [, group] of genGroups) {
    group.forEach((id, i) => yPos.set(id, i));
  }

  // Iterative median refinement (Sugiyama-style).
  // Sweep left-to-right then right-to-left, assigning each node the
  // median Y of its connected neighbours in the adjacent generation.
  // A few passes is enough for convergence on typical diagrams.
  const PASSES = 4;

  for (let pass = 0; pass < PASSES; pass++) {
    // Forward sweep: use parents' Y to position children
    for (let gen = 1; gen <= maxXRank; gen++) {
      const group = genGroups.get(gen);
      if (!group) continue;

      for (const id of group) {
        const parents = incoming.get(id);
        if (!parents || parents.size === 0) continue;
        const parentYs = Array.from(parents)
          .map((p) => yPos.get(p) ?? 0)
          .sort((a, b) => a - b);
        yPos.set(id, median(parentYs));
      }
      // Re-pack to remove fractional positions and resolve overlaps
      repack(group, yPos);
    }

    // Backward sweep: use children's Y to refine parents
    for (let gen = maxXRank - 1; gen >= 0; gen--) {
      const group = genGroups.get(gen);
      if (!group) continue;

      for (const id of group) {
        const children = outgoing.get(id);
        if (!children || children.size === 0) continue;
        const childYs = Array.from(children)
          .map((c) => yPos.get(c) ?? 0)
          .sort((a, b) => a - b);
        yPos.set(id, median(childYs));
      }
      repack(group, yPos);
    }
  }

  // ── Final integer ranks ──────────────────────────────────────────
  // Re-pack all generations to produce clean 0-based integer y-ranks
  for (const [, group] of genGroups) {
    repack(group, yPos);
  }

  return nodeIds.map((id) => ({
    id,
    xRank: generation.get(id) ?? 0,
    yRank: yPos.get(id) ?? 0,
  }));
}

// ── Helpers ────────────────────────────────────────────────────────

/** Median of a sorted numeric array. */
function median(sorted: number[]): number {
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Sort group by current Y position, then assign sequential integer
 * ranks (0, 1, 2, …) preserving relative order. This eliminates
 * fractional medians and guarantees no two siblings share a Y rank.
 */
function repack(group: string[], yPos: Map<string, number>) {
  group.sort((a, b) => (yPos.get(a) ?? 0) - (yPos.get(b) ?? 0));
  group.forEach((id, i) => yPos.set(id, i));
}

// ── Field port directions ──────────────────────────────────────────

/**
 * Determine field port directions by scanning edges.
 * Returns a map: nodeId -> { attributeKey -> "in" | "out" | "both" }
 */
export function computeFieldPorts(
  edges: { from: string; to: string }[],
): Map<string, Map<string, "in" | "out" | "both">> {
  const result = new Map<string, Map<string, "in" | "out" | "both">>();

  const setDir = (nodeId: string, attr: string, dir: "in" | "out") => {
    let nodeMap = result.get(nodeId);
    if (!nodeMap) {
      nodeMap = new Map();
      result.set(nodeId, nodeMap);
    }
    const existing = nodeMap.get(attr);
    if (existing && existing !== dir) {
      nodeMap.set(attr, "both");
    } else {
      nodeMap.set(attr, dir);
    }
  };

  for (const e of edges) {
    const fromRef = parseEdgeRef(e.from);
    const toRef = parseEdgeRef(e.to);
    if (fromRef.attribute) setDir(fromRef.nodeId, fromRef.attribute, "out");
    if (toRef.attribute) setDir(toRef.nodeId, toRef.attribute, "in");
  }

  return result;
}
