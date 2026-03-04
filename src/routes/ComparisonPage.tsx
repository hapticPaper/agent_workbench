import { useState, useEffect, useCallback } from "react";
import { useNavigate } from "react-router";
import { Group, Panel, Separator } from "react-resizable-panels";
import { useAppStore } from "../stores/useAppStore";
import { sidecarCall } from "../lib/sidecar";
import { MdxViewer } from "../components/viewer/MdxViewer";
import type { AgentRun } from "../../shared/types/models";
import type {
  ComparisonData,
  ComparisonViewMode,
  DiffResult,
} from "../stores/slices/comparisonSlice";
import {
  GitCompare,
  BarChart3,
  Eye,
  List,
  RefreshCw,
  Star,
  Trophy,
  Zap,
  Shield,
  Clock,
  DollarSign,
  Loader2,
} from "lucide-react";

export function ComparisonPage() {
  const savedRuns = useAppStore((s) => s.savedRuns);
  const setSavedRuns = useAppStore((s) => s.setSavedRuns);
  const selectedRunIds = useAppStore((s) => s.selectedRunIds);
  const setSelectedRunIds = useAppStore((s) => s.setSelectedRunIds);
  const viewMode = useAppStore((s) => s.viewMode);
  const setViewMode = useAppStore((s) => s.setViewMode);
  const comparisonData = useAppStore((s) => s.comparisonData);
  const setComparisonData = useAppStore((s) => s.setComparisonData);
  const comparisonLoading = useAppStore((s) => s.comparisonLoading);
  const setComparisonLoading = useAppStore((s) => s.setComparisonLoading);
  const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId);

  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadRuns = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const runs = await sidecarCall<AgentRun[]>("listRuns", {
        workspaceId: activeWorkspaceId ?? undefined,
      });
      setSavedRuns(runs);
    } catch (err) {
      setError(`Failed to load runs: ${err}`);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, setSavedRuns]);

  useEffect(() => {
    loadRuns();
  }, [loadRuns]);

  const toggleRunSelection = (runId: string) => {
    if (selectedRunIds.includes(runId)) {
      setSelectedRunIds(selectedRunIds.filter((id) => id !== runId));
    } else {
      setSelectedRunIds([...selectedRunIds, runId]);
    }
  };

  const compareSelected = useCallback(async () => {
    if (selectedRunIds.length < 2) return;
    setComparisonLoading(true);
    setError(null);
    try {
      const data = await sidecarCall<ComparisonData>("compareRuns", {
        runIds: selectedRunIds,
      });
      setComparisonData(data);
    } catch (err) {
      setError(`Failed to compare runs: ${err}`);
    } finally {
      setComparisonLoading(false);
    }
  }, [selectedRunIds, setComparisonData, setComparisonLoading]);

  const viewModes: Array<{ id: ComparisonViewMode; label: string; icon: typeof Eye }> = [
    { id: "rendered", label: "Rendered", icon: Eye },
    { id: "diff", label: "Diff", icon: GitCompare },
    { id: "traces", label: "Traces", icon: List },
    { id: "metrics", label: "Metrics", icon: BarChart3 },
  ];

  return (
    <div className="absolute inset-0 flex flex-col overflow-hidden">
      {error && (
        <div className="bg-[var(--color-error)]/10 px-3 py-1.5 text-xs text-[var(--color-error)]">
          {error}
        </div>
      )}
      {/* Header */}
      <div className="flex items-center justify-between border-b border-[var(--color-border)] px-4 py-2">
        <div className="flex items-center gap-3">
          <h2 className="text-sm font-medium text-[var(--color-text)]">
            Compare Runs
          </h2>
          <button
            onClick={loadRuns}
            disabled={loading}
            className="text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>

        <div className="flex items-center gap-2">
          {comparisonData && (
            <div className="flex items-center gap-1 rounded border border-[var(--color-border)] p-0.5">
              {viewModes.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  onClick={() => setViewMode(id)}
                  className={`flex items-center gap-1 rounded px-2 py-1 text-xs ${
                    viewMode === id
                      ? "bg-[var(--color-accent)]/10 text-[var(--color-accent)]"
                      : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  {label}
                </button>
              ))}
            </div>
          )}

          <button
            onClick={compareSelected}
            disabled={selectedRunIds.length < 2 || comparisonLoading}
            className="flex items-center gap-1.5 rounded bg-[var(--color-accent)] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
          >
            {comparisonLoading ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <GitCompare className="h-3 w-3" />
            )}
            {comparisonLoading ? "Comparing..." : `Compare (${selectedRunIds.length})`}
          </button>
        </div>
      </div>

      <Group
        orientation="horizontal"
        className="min-h-0 flex-1"
      >
        {/* Run selector sidebar */}
        <Panel id="runSelector" defaultSize="25%" minSize="15%" maxSize="35%">
          <div className="flex h-full flex-col">
            <div className="border-b border-[var(--color-border)] px-3 py-2">
              <span className="text-xs font-medium uppercase tracking-wide text-[var(--color-text-muted)]">
                Saved Runs ({savedRuns.length})
              </span>
            </div>
            <div className="flex-1 overflow-auto">
              {savedRuns.length === 0 ? (
                <div className="flex flex-col items-center gap-2 p-4 text-center">
                  {loading ? (
                    <p className="text-xs text-[var(--color-text-muted)]">Loading runs...</p>
                  ) : (
                    <>
                      <BarChart3 size={24} strokeWidth={1} className="text-[var(--color-text-muted)] opacity-30" />
                      <p className="text-xs text-[var(--color-text-muted)]">No completed runs yet</p>
                      <button
                        onClick={() => navigate("/run")}
                        className="mt-1 rounded border border-[var(--color-border)] px-3 py-1 text-xs text-[var(--color-text-muted)] hover:border-[var(--color-accent)] hover:text-[var(--color-text)]"
                      >
                        Configure a run
                      </button>
                    </>
                  )}
                </div>
              ) : (
                savedRuns.map((run) => (
                  <RunCard
                    key={run.id}
                    run={run}
                    selected={selectedRunIds.includes(run.id)}
                    onToggle={() => toggleRunSelection(run.id)}
                  />
                ))
              )}
            </div>
          </div>
        </Panel>

        <Separator className="w-1.5 cursor-col-resize bg-[var(--color-border)] transition-colors hover:bg-[var(--color-accent)]" />

        {/* Comparison content */}
        <Panel id="comparisonContent" defaultSize="75%" minSize="50%">
          {comparisonData ? (
            <ComparisonContent data={comparisonData} viewMode={viewMode} />
          ) : (
            <div className="flex h-full items-center justify-center text-[var(--color-text-muted)]">
              <div className="text-center">
                <GitCompare className="mx-auto mb-3 h-8 w-8 opacity-30" />
                <p className="text-sm">Select 2+ runs and click Compare</p>
              </div>
            </div>
          )}
        </Panel>
      </Group>
    </div>
  );
}

function RunCard({
  run,
  selected,
  onToggle,
}: {
  run: AgentRun;
  selected: boolean;
  onToggle: () => void;
}) {
  const date = new Date(run.startedAt);
  const timeStr = date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <button
      onClick={onToggle}
      className={`flex w-full items-start gap-2 border-b border-[var(--color-border)] p-3 text-left text-xs ${
        selected
          ? "bg-[var(--color-accent)]/10"
          : "hover:bg-[var(--color-bg-primary)]"
      }`}
    >
      <div
        className={`mt-0.5 h-3.5 w-3.5 shrink-0 rounded border ${
          selected
            ? "border-[var(--color-accent)] bg-[var(--color-accent)]"
            : "border-[var(--color-border)]"
        }`}
      >
        {selected && (
          <svg viewBox="0 0 14 14" className="h-full w-full text-white">
            <path
              d="M3 7l3 3 5-5"
              stroke="currentColor"
              strokeWidth="2"
              fill="none"
            />
          </svg>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between">
          <span className="font-medium text-[var(--color-text)]">
            {run.config.modelId.split("-").slice(0, 2).join(" ")}
          </span>
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] ${
              run.status === "completed"
                ? "bg-green-500/10 text-green-400"
                : run.status === "failed"
                  ? "bg-red-500/10 text-red-400"
                  : "bg-yellow-500/10 text-yellow-400"
            }`}
          >
            {run.status}
          </span>
        </div>
        <p className="mt-0.5 truncate text-[var(--color-text-muted)]">
          {run.config.prompt.slice(0, 60)}
        </p>
        <div className="mt-1 flex items-center gap-2 text-[10px] text-[var(--color-text-muted)]">
          <span>{timeStr}</span>
          <span>${run.metrics.estimatedCostUsd.toFixed(4)}</span>
          <span>{(run.metrics.wallTimeMs / 1000).toFixed(1)}s</span>
          {run.qualityRating && (
            <span className="flex items-center gap-0.5">
              <Star className="h-2.5 w-2.5 text-yellow-400" />
              {run.qualityRating}
            </span>
          )}
        </div>
      </div>
    </button>
  );
}

function ComparisonContent({
  data,
  viewMode,
}: {
  data: ComparisonData;
  viewMode: ComparisonViewMode;
}) {
  switch (viewMode) {
    case "rendered":
      return <RenderedView runs={data.runs} />;
    case "diff":
      return <DiffView runs={data.runs} diffs={data.diffs} />;
    case "traces":
      return <TracesView runs={data.runs} />;
    case "metrics":
      return <MetricsView data={data} />;
  }
}

function RenderedView({ runs }: { runs: AgentRun[] }) {
  return (
    <div className="flex h-full">
      {runs.map((run, i) => (
        <div
          key={run.id}
          className={`flex flex-1 flex-col ${
            i < runs.length - 1 ? "border-r border-[var(--color-border)]" : ""
          }`}
        >
          <div className="border-b border-[var(--color-border)] px-3 py-2">
            <span className="text-xs font-medium text-[var(--color-text)]">
              {run.config.modelId}
            </span>
          </div>
          <div className="flex-1 overflow-auto">
            <MdxViewer source={run.output.raw} />
          </div>
        </div>
      ))}
    </div>
  );
}

function DiffView({
  runs,
  diffs,
}: {
  runs: AgentRun[];
  diffs: Record<string, DiffResult>;
}) {
  if (runs.length < 2) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-[var(--color-text-muted)]">
        Need at least 2 runs for diff
      </div>
    );
  }

  const key = `${runs[0].id}:${runs[1].id}`;
  const diff = diffs[key];

  if (!diff) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-[var(--color-text-muted)]">
        No diff data available
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-4 border-b border-[var(--color-border)] px-4 py-2 text-xs">
        <span className="text-green-400">+{diff.stats.added} added</span>
        <span className="text-red-400">-{diff.stats.removed} removed</span>
        <span className="text-[var(--color-text-muted)]">
          {diff.stats.unchanged} unchanged
        </span>
      </div>
      <div className="flex-1 overflow-auto p-4">
        <pre className="font-mono text-xs leading-5">
          {diff.changes.map((change, i) =>
            change.lines.map((line, j) => (
              <div
                key={`${i}-${j}`}
                className={`px-2 ${
                  change.type === "add"
                    ? "bg-green-500/10 text-green-300"
                    : change.type === "remove"
                      ? "bg-red-500/10 text-red-300"
                      : "text-[var(--color-text-muted)]"
                }`}
              >
                <span className="mr-3 inline-block w-4 select-none opacity-50">
                  {change.type === "add" ? "+" : change.type === "remove" ? "-" : " "}
                </span>
                {line}
              </div>
            )),
          )}
        </pre>
      </div>
    </div>
  );
}

function TracesView({ runs }: { runs: AgentRun[] }) {
  return (
    <div className="flex h-full">
      {runs.map((run, i) => (
        <div
          key={run.id}
          className={`flex flex-1 flex-col ${
            i < runs.length - 1 ? "border-r border-[var(--color-border)]" : ""
          }`}
        >
          <div className="border-b border-[var(--color-border)] px-3 py-2">
            <span className="text-xs font-medium text-[var(--color-text)]">
              {run.config.modelId} — {run.trace.length} events
            </span>
          </div>
          <div className="flex-1 overflow-auto p-2">
            {run.trace.map((event) => (
              <div
                key={event.id}
                className="mb-1 rounded border border-[var(--color-border)] p-2 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`font-medium ${
                      event.type === "error"
                        ? "text-red-400"
                        : event.type === "tool_call"
                          ? "text-[var(--color-accent)]"
                          : "text-[var(--color-text)]"
                    }`}
                  >
                    {event.type === "tool_call" ? event.name : event.type}
                  </span>
                  <span className="text-[var(--color-text-muted)]">
                    {new Date(event.timestamp).toLocaleTimeString()}
                  </span>
                </div>
                {event.output != null && (
                  <pre className="mt-1 max-h-20 overflow-hidden truncate text-[var(--color-text-muted)]">
                    {typeof event.output === "string"
                      ? (event.output as string).slice(0, 200)
                      : JSON.stringify(event.output).slice(0, 200)}
                  </pre>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function MetricsView({ data }: { data: ComparisonData }) {
  const { deltas, summary } = data.metrics;

  const summaryItems = [
    { label: "Cheapest", runId: summary.cheapestRunId, icon: DollarSign },
    { label: "Fastest", runId: summary.fastestRunId, icon: Zap },
    { label: "Fewest Tools", runId: summary.fewestToolCallsRunId, icon: Clock },
    { label: "Fewest Flags", runId: summary.fewestGuardianFlagsRunId, icon: Shield },
  ];

  const getModelLabel = (runId: string | null) => {
    if (!runId) return "—";
    const run = data.runs.find((r) => r.id === runId);
    return run?.config.modelId ?? runId.slice(0, 8);
  };

  return (
    <div className="flex h-full flex-col overflow-auto p-4">
      <div className="mb-6 grid grid-cols-4 gap-3">
        {summaryItems.map(({ label, runId, icon: Icon }) => (
          <div
            key={label}
            className="rounded border border-[var(--color-border)] p-3"
          >
            <div className="flex items-center gap-1.5 text-xs text-[var(--color-text-muted)]">
              <Icon className="h-3 w-3" />
              {label}
            </div>
            <div className="mt-1 flex items-center gap-1">
              <Trophy className="h-3 w-3 text-yellow-400" />
              <span className="text-sm font-medium text-[var(--color-text)]">
                {getModelLabel(runId)}
              </span>
            </div>
          </div>
        ))}
      </div>

      <div className="rounded border border-[var(--color-border)]">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-[var(--color-border)] bg-[var(--color-bg-primary)]">
              <th className="px-3 py-2 text-left font-medium text-[var(--color-text-muted)]">
                Metric
              </th>
              {data.runs.map((run) => (
                <th
                  key={run.id}
                  className="px-3 py-2 text-right font-medium text-[var(--color-text-muted)]"
                >
                  {run.config.modelId}
                </th>
              ))}
              <th className="px-3 py-2 text-right font-medium text-[var(--color-text-muted)]">
                Delta
              </th>
            </tr>
          </thead>
          <tbody>
            {deltas.map((delta) => {
              const minVal = Math.min(...delta.values.map((v) => v.value));
              return (
                <tr
                  key={delta.field}
                  className="border-b border-[var(--color-border)]"
                >
                  <td className="px-3 py-2 text-[var(--color-text)]">
                    {delta.label}
                  </td>
                  {delta.values.map((v) => {
                    const isBest =
                      delta.preference === "lower_better" &&
                      v.value === minVal &&
                      delta.values.length > 1;
                    return (
                      <td
                        key={v.runId}
                        className={`px-3 py-2 text-right ${
                          isBest
                            ? "font-medium text-green-400"
                            : "text-[var(--color-text)]"
                        }`}
                      >
                        {formatValue(delta.field, v.value)}
                      </td>
                    );
                  })}
                  <td className="px-3 py-2 text-right text-[var(--color-text-muted)]">
                    {delta.deltaPercent !== null
                      ? `${delta.deltaPercent > 0 ? "+" : ""}${delta.deltaPercent.toFixed(1)}%`
                      : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function formatValue(field: string, value: number): string {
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
