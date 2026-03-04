/**
 * Metrics aggregation and delta computation for comparing runs.
 */

import type { RunMetrics, AgentRun } from "../../../shared/types/models";

// ── Types ────────────────────────────────────────────────────────────

export interface MetricsDelta {
  field: string;
  label: string;
  values: Array<{ runId: string; value: number }>;
  /** Absolute delta between min and max. */
  delta: number;
  /** Percentage change from first run to last. */
  deltaPercent: number | null;
  /** "lower_better" or "higher_better" or "neutral". */
  preference: "lower_better" | "higher_better" | "neutral";
}

export interface ComparisonMetrics {
  deltas: MetricsDelta[];
  summary: {
    cheapestRunId: string | null;
    fastestRunId: string | null;
    fewestToolCallsRunId: string | null;
    fewestGuardianFlagsRunId: string | null;
  };
}

// ── Metric definitions ──────────────────────────────────────────────

interface MetricDef {
  field: keyof RunMetrics;
  label: string;
  preference: MetricsDelta["preference"];
  format?: (v: number) => string;
}

const METRIC_DEFS: MetricDef[] = [
  { field: "totalTokensInput", label: "Input Tokens", preference: "lower_better" },
  { field: "totalTokensOutput", label: "Output Tokens", preference: "neutral" },
  { field: "totalTokens", label: "Total Tokens", preference: "lower_better" },
  { field: "estimatedCostUsd", label: "Est. Cost (USD)", preference: "lower_better" },
  { field: "wallTimeMs", label: "Wall Time (ms)", preference: "lower_better" },
  { field: "toolCallCount", label: "Tool Calls", preference: "neutral" },
  { field: "guardianFlagCount", label: "Guardian Flags", preference: "lower_better" },
];

// ── Compute ─────────────────────────────────────────────────────────

/**
 * Compute comparison metrics across multiple runs.
 */
export function computeComparisonMetrics(
  runs: Array<{ id: string; metrics: RunMetrics }>,
): ComparisonMetrics {
  const deltas: MetricsDelta[] = METRIC_DEFS.map((def) => {
    const values = runs.map((r) => ({
      runId: r.id,
      value: r.metrics[def.field] as number,
    }));

    const nums = values.map((v) => v.value);
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    const delta = max - min;

    let deltaPercent: number | null = null;
    if (values.length >= 2 && values[0].value !== 0) {
      deltaPercent =
        ((values[values.length - 1].value - values[0].value) /
          values[0].value) *
        100;
    }

    return {
      field: def.field,
      label: def.label,
      values,
      delta,
      deltaPercent,
      preference: def.preference,
    };
  });

  // Summary: find best runs
  const summary = {
    cheapestRunId: findMinRun(runs, "estimatedCostUsd"),
    fastestRunId: findMinRun(runs, "wallTimeMs"),
    fewestToolCallsRunId: findMinRun(runs, "toolCallCount"),
    fewestGuardianFlagsRunId: findMinRun(runs, "guardianFlagCount"),
  };

  return { deltas, summary };
}

function findMinRun(
  runs: Array<{ id: string; metrics: RunMetrics }>,
  field: keyof RunMetrics,
): string | null {
  if (runs.length === 0) return null;

  let minId = runs[0].id;
  let minVal = runs[0].metrics[field] as number;

  for (const r of runs) {
    const val = r.metrics[field] as number;
    if (val < minVal) {
      minVal = val;
      minId = r.id;
    }
  }

  return minId;
}

/**
 * Format a metric value for display.
 */
export function formatMetricValue(field: string, value: number): string {
  switch (field) {
    case "estimatedCostUsd":
      return `$${value.toFixed(4)}`;
    case "wallTimeMs":
      return value > 1000
        ? `${(value / 1000).toFixed(1)}s`
        : `${Math.round(value)}ms`;
    default:
      return value.toLocaleString();
  }
}
