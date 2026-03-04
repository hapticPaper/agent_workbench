/**
 * Myers diff algorithm for comparing MDX/text output between runs.
 * Produces a list of diff hunks (add/remove/equal) that can be rendered
 * in a side-by-side or unified view.
 */

// ── Types ────────────────────────────────────────────────────────────

export type DiffChangeType = "equal" | "add" | "remove";

export interface DiffChange {
  type: DiffChangeType;
  /** Lines in this hunk. */
  lines: string[];
  /** Starting line number in the "old" text (0-based). */
  oldStart: number;
  /** Starting line number in the "new" text (0-based). */
  newStart: number;
}

export interface DiffResult {
  changes: DiffChange[];
  stats: {
    added: number;
    removed: number;
    unchanged: number;
  };
}

// ── Myers diff ──────────────────────────────────────────────────────

/**
 * Compute an edit script between two arrays of lines using a simplified
 * Myers diff. Returns shortest-edit-script operations.
 */
function myersDiff(oldLines: string[], newLines: string[]): DiffChange[] {
  const n = oldLines.length;
  const m = newLines.length;
  const max = n + m;

  // Shortcut: if either is empty
  if (n === 0 && m === 0) return [];
  if (n === 0) return [{ type: "add", lines: newLines, oldStart: 0, newStart: 0 }];
  if (m === 0) return [{ type: "remove", lines: oldLines, oldStart: 0, newStart: 0 }];

  // v[k] = furthest reaching x for diagonal k
  const v: Record<number, number> = { 1: 0 };
  const trace: Array<Record<number, number>> = [];

  for (let d = 0; d <= max; d++) {
    const vSnap: Record<number, number> = {};

    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && (v[k - 1] ?? -1) < (v[k + 1] ?? -1))) {
        x = v[k + 1] ?? 0;
      } else {
        x = (v[k - 1] ?? 0) + 1;
      }

      let y = x - k;

      // Follow diagonal (equal lines)
      while (x < n && y < m && oldLines[x] === newLines[y]) {
        x++;
        y++;
      }

      v[k] = x;
      vSnap[k] = x;

      if (x >= n && y >= m) {
        trace.push(vSnap);
        return backtrack(trace, oldLines, newLines);
      }
    }

    trace.push(vSnap);
  }

  // Shouldn't reach here but fallback
  return [
    { type: "remove", lines: oldLines, oldStart: 0, newStart: 0 },
    { type: "add", lines: newLines, oldStart: n, newStart: 0 },
  ];
}

function backtrack(
  trace: Array<Record<number, number>>,
  oldLines: string[],
  newLines: string[],
): DiffChange[] {
  const n = oldLines.length;
  const m = newLines.length;

  // Build reverse path of (x, y, type) moves
  const moves: Array<{ x: number; y: number; type: DiffChangeType }> = [];

  let x = n;
  let y = m;

  for (let d = trace.length - 1; d > 0; d--) {
    const v = trace[d - 1];
    const k = x - y;

    let prevK: number;
    if (k === -d || (k !== d && (v[k - 1] ?? -1) < (v[k + 1] ?? -1))) {
      prevK = k + 1;
    } else {
      prevK = k - 1;
    }

    let prevX = v[prevK] ?? 0;
    let prevY = prevX - prevK;

    // Diagonal (equal)
    while (x > prevX && y > prevY) {
      x--;
      y--;
      moves.unshift({ x, y, type: "equal" });
    }

    if (d > 0) {
      if (x === prevX) {
        // Insertion (moving down)
        y--;
        moves.unshift({ x, y, type: "add" });
      } else {
        // Deletion (moving right)
        x--;
        moves.unshift({ x, y, type: "remove" });
      }
    }

    x = prevX;
    y = prevY;
  }

  // Handle remaining diagonal at d=0
  while (x > 0 && y > 0) {
    x--;
    y--;
    moves.unshift({ x, y, type: "equal" });
  }

  // Group consecutive moves of the same type into DiffChanges
  return groupMoves(moves, oldLines, newLines);
}

function groupMoves(
  moves: Array<{ x: number; y: number; type: DiffChangeType }>,
  oldLines: string[],
  newLines: string[],
): DiffChange[] {
  if (moves.length === 0) return [];

  const changes: DiffChange[] = [];
  let current: DiffChange = {
    type: moves[0].type,
    lines: [],
    oldStart: moves[0].x,
    newStart: moves[0].y,
  };

  for (const move of moves) {
    if (move.type !== current.type) {
      changes.push(current);
      current = {
        type: move.type,
        lines: [],
        oldStart: move.x,
        newStart: move.y,
      };
    }

    if (move.type === "remove") {
      current.lines.push(oldLines[move.x]);
    } else if (move.type === "add") {
      current.lines.push(newLines[move.y]);
    } else {
      current.lines.push(oldLines[move.x]);
    }
  }

  if (current.lines.length > 0) {
    changes.push(current);
  }

  return changes;
}

// ── Public API ───────────────────────────────────────────────────────

/**
 * Compute a diff between two text strings.
 * Splits by newline and applies Myers diff.
 */
export function computeDiff(oldText: string, newText: string): DiffResult {
  const oldLines = oldText.split("\n");
  const newLines = newText.split("\n");

  const changes = myersDiff(oldLines, newLines);

  let added = 0;
  let removed = 0;
  let unchanged = 0;

  for (const c of changes) {
    switch (c.type) {
      case "add":
        added += c.lines.length;
        break;
      case "remove":
        removed += c.lines.length;
        break;
      case "equal":
        unchanged += c.lines.length;
        break;
    }
  }

  return { changes, stats: { added, removed, unchanged } };
}

/**
 * Compare multiple runs' outputs pairwise.
 * Returns a map of "runIdA:runIdB" → DiffResult.
 */
export function compareRunOutputs(
  runs: Array<{ id: string; output: string }>,
): Record<string, DiffResult> {
  const results: Record<string, DiffResult> = {};

  for (let i = 0; i < runs.length; i++) {
    for (let j = i + 1; j < runs.length; j++) {
      const key = `${runs[i].id}:${runs[j].id}`;
      results[key] = computeDiff(runs[i].output, runs[j].output);
    }
  }

  return results;
}
