import { useState, useEffect, useCallback } from "react";
import { useNavigate } from "react-router";
import {
  Group,
  Panel,
  Separator,
  usePanelRef,
} from "react-resizable-panels";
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
  Tag,
  Trophy,
  Zap,
  Shield,
  Clock,
  DollarSign,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";

function runDisplayLabel(run: AgentRun): string {
  return run.label?.trim() || run.config.modelId;
}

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
  const savedRunsPanelRef = usePanelRef();
  const [savedRunsCollapsed, setSavedRunsCollapsed] = useState(false);

  const toggleSavedRunsPanel = () => {
    const handle = savedRunsPanelRef.current;
    if (!handle) return;
    if (handle.isCollapsed()) handle.expand();
    else handle.collapse();
  };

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
        <div className="bg-[var(--ui-error)]/10 px-3 py-1.5 text-xs text-[var(--ui-error)]">
          {error}
        </div>
      )}
      {/* Header */}
      <div className="flex items-center justify-between border-b border-[var(--ui-border)] px-4 py-2">
        <div className="flex items-center gap-3">
          <button
            onClick={toggleSavedRunsPanel}
            className="text-[var(--ui-fg-muted)] hover:text-[var(--ui-fg)]"
            title={savedRunsCollapsed ? "Show saved runs" : "Hide saved runs"}
          >
            {savedRunsCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
          <h2 className="text-sm font-medium text-[var(--ui-fg)]">
            Compare Runs
          </h2>
          <button
            onClick={loadRuns}
            disabled={loading}
            className="text-[var(--ui-fg-muted)] hover:text-[var(--ui-fg)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>

        <div className="flex items-center gap-2">
          {comparisonData && (
            <div className="flex items-center gap-1 rounded border border-[var(--ui-border)] p-0.5">
              {viewModes.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  onClick={() => setViewMode(id)}
                  className={`flex items-center gap-1 rounded px-2 py-1 text-xs ${
                    viewMode === id
                      ? "bg-[var(--ui-accent)]/10 text-[var(--ui-accent)]"
                      : "text-[var(--ui-fg-muted)] hover:text-[var(--ui-fg)]"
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
            className="flex items-center gap-1.5 rounded bg-[var(--ui-accent)] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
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
        <Panel
          id="runSelector"
          panelRef={savedRunsPanelRef}
          defaultSize="25%"
          minSize="15%"
          maxSize="35%"
          collapsible
          collapsedSize={0}
          onResize={(size) => setSavedRunsCollapsed(size.asPercentage < 1)}
        >
          <div className="flex h-full flex-col">
            <div className="flex items-center justify-between border-b border-[var(--ui-border)] px-3 py-2">
              <span className="text-xs font-medium uppercase tracking-wide text-[var(--ui-fg-muted)]">
                Saved Runs ({savedRuns.length})
              </span>
              <button
                onClick={toggleSavedRunsPanel}
                className="text-[var(--ui-fg-muted)] hover:text-[var(--ui-fg)]"
                title="Hide saved runs"
              >
                <PanelLeftClose className="h-3 w-3" />
              </button>
            </div>
            <div className="flex-1 overflow-auto">
              {savedRuns.length === 0 ? (
                <div className="flex flex-col items-center gap-2 p-4 text-center">
                  {loading ? (
                    <p className="text-xs text-[var(--ui-fg-muted)]">Loading runs...</p>
                  ) : (
                    <>
                      <BarChart3 size={24} strokeWidth={1} className="text-[var(--ui-fg-muted)] opacity-30" />
                      <p className="text-xs text-[var(--ui-fg-muted)]">No completed runs yet</p>
                      <button
                        onClick={() => navigate("/run")}
                        className="mt-1 rounded border border-[var(--ui-border)] px-3 py-1 text-xs text-[var(--ui-fg-muted)] hover:border-[var(--ui-accent)] hover:text-[var(--ui-fg)]"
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

        <Separator className="w-1.5 cursor-col-resize bg-[var(--ui-border)] transition-colors hover:bg-[var(--ui-accent)]" />

        {/* Comparison content */}
        <Panel id="comparisonContent" defaultSize="75%" minSize="50%">
          {comparisonData ? (
            <ComparisonContent data={comparisonData} viewMode={viewMode} />
          ) : (
            <div className="flex h-full items-center justify-center text-[var(--ui-fg-muted)]">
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

  // Foreground inside a selected row inherits from list.activeSelectionForeground
  // (--ui-list-selected-fg) so high-contrast themes (Slack: blue selection +
  // white fg) read correctly. Unselected rows fall back to --ui-fg.
  const fg = selected ? "var(--ui-list-selected-fg)" : "var(--ui-fg)";
  const fgMuted = selected
    ? "color-mix(in srgb, var(--ui-list-selected-fg) 70%, transparent)"
    : "var(--ui-fg-muted)";

  return (
    <button
      onClick={onToggle}
      style={{
        background: selected ? "var(--ui-list-selected)" : undefined,
        color: fg,
      }}
      className={`flex w-full items-start gap-2 border-b border-[var(--ui-border)] p-3 text-left text-xs ${
        selected ? "" : "hover:bg-[var(--ui-list-hover)]"
      }`}
    >
      <div
        className={`mt-0.5 h-3.5 w-3.5 shrink-0 rounded border ${
          selected
            ? "border-[var(--ui-list-selected-fg)] bg-[var(--ui-list-selected-fg)]"
            : "border-[var(--ui-border)]"
        }`}
      >
        {selected && (
          <svg
            viewBox="0 0 14 14"
            className="h-full w-full"
            style={{ color: "var(--ui-list-selected)" }}
          >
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
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1 font-medium" style={{ color: fg }}>
            {run.label?.trim() ? (
              <>
                <Tag
                  className="h-2.5 w-2.5 shrink-0"
                  style={{ color: selected ? fg : "var(--ui-accent)" }}
                />
                <span className="truncate">{run.label}</span>
              </>
            ) : (
              <span className="truncate">
                {run.config.modelId.split("-").slice(0, 2).join(" ")}
              </span>
            )}
          </span>
          <span
            className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${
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
        <p className="mt-0.5 truncate" style={{ color: fgMuted }}>
          {run.config.prompt.slice(0, 60)}
        </p>
        <div className="mt-1 flex items-center gap-2 text-[10px]" style={{ color: fgMuted }}>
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
  const defaultSize = `${(100 / runs.length).toFixed(2)}%`;
  return (
    <Group orientation="horizontal" className="h-full">
      {runs.map((run, i) => (
        <RunColumn
          key={run.id}
          panelId={`rendered-${run.id}`}
          defaultSize={defaultSize}
          showSeparatorAfter={i < runs.length - 1}
        >
          <div className="border-b border-[var(--ui-border)] px-3 py-2">
            <div className="text-xs font-medium text-[var(--ui-fg)]">
              {runDisplayLabel(run)}
            </div>
            {run.label?.trim() && (
              <div className="text-[10px] text-[var(--ui-fg-muted)]">
                {run.config.modelId}
              </div>
            )}
          </div>
          <div className="flex-1 overflow-auto">
            <MdxViewer source={run.output.raw} />
          </div>
        </RunColumn>
      ))}
    </Group>
  );
}

function RunColumn({
  panelId,
  defaultSize,
  showSeparatorAfter,
  children,
}: {
  panelId: string;
  defaultSize: string;
  showSeparatorAfter: boolean;
  children: React.ReactNode;
}) {
  return (
    <>
      <Panel id={panelId} defaultSize={defaultSize} minSize="10%">
        <div className="flex h-full flex-col">{children}</div>
      </Panel>
      {showSeparatorAfter && (
        <Separator className="w-1.5 cursor-col-resize bg-[var(--ui-border)] transition-colors hover:bg-[var(--ui-accent)]" />
      )}
    </>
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
      <div className="flex h-full items-center justify-center text-sm text-[var(--ui-fg-muted)]">
        Need at least 2 runs for diff
      </div>
    );
  }

  const key = `${runs[0].id}:${runs[1].id}`;
  const diff = diffs[key];

  if (!diff) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-[var(--ui-fg-muted)]">
        No diff data available
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-4 border-b border-[var(--ui-border)] px-4 py-2 text-xs">
        <span className="text-green-400">+{diff.stats.added} added</span>
        <span className="text-red-400">-{diff.stats.removed} removed</span>
        <span className="text-[var(--ui-fg-muted)]">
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
                      : "text-[var(--ui-fg-muted)]"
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
  const defaultSize = `${(100 / runs.length).toFixed(2)}%`;
  return (
    <Group orientation="horizontal" className="h-full">
      {runs.map((run, i) => (
        <RunColumn
          key={run.id}
          panelId={`traces-${run.id}`}
          defaultSize={defaultSize}
          showSeparatorAfter={i < runs.length - 1}
        >
          <div className="border-b border-[var(--ui-border)] px-3 py-2">
            <span className="text-xs font-medium text-[var(--ui-fg)]">
              {runDisplayLabel(run)} — {run.trace.length} events
            </span>
          </div>
          <div className="flex-1 overflow-auto p-2">
            {run.trace.map((event) => (
              <div
                key={event.id}
                className="mb-1 rounded border border-[var(--ui-border)] p-2 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`font-medium ${
                      event.type === "error"
                        ? "text-red-400"
                        : event.type === "tool_call"
                          ? "text-[var(--ui-accent)]"
                          : "text-[var(--ui-fg)]"
                    }`}
                  >
                    {event.type === "tool_call" ? event.name : event.type}
                  </span>
                  <span className="text-[var(--ui-fg-muted)]">
                    {new Date(event.timestamp).toLocaleTimeString()}
                  </span>
                </div>
                {event.output != null && (
                  <pre className="mt-1 max-h-20 overflow-hidden truncate text-[var(--ui-fg-muted)]">
                    {typeof event.output === "string"
                      ? (event.output as string).slice(0, 200)
                      : JSON.stringify(event.output).slice(0, 200)}
                  </pre>
                )}
              </div>
            ))}
          </div>
        </RunColumn>
      ))}
    </Group>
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
    return run ? runDisplayLabel(run) : runId.slice(0, 8);
  };

  return (
    <div className="flex h-full flex-col overflow-auto p-4">
      <div className="mb-6 grid grid-cols-4 gap-3">
        {summaryItems.map(({ label, runId, icon: Icon }) => (
          <div
            key={label}
            className="rounded border border-[var(--ui-border)] p-3"
          >
            <div className="flex items-center gap-1.5 text-xs text-[var(--ui-fg-muted)]">
              <Icon className="h-3 w-3" />
              {label}
            </div>
            <div className="mt-1 flex items-center gap-1">
              <Trophy className="h-3 w-3 text-yellow-400" />
              <span className="text-sm font-medium text-[var(--ui-fg)]">
                {getModelLabel(runId)}
              </span>
            </div>
          </div>
        ))}
      </div>

      <div className="rounded border border-[var(--ui-border)]">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-[var(--ui-border)] bg-[var(--ui-bg)]">
              <th className="px-3 py-2 text-left font-medium text-[var(--ui-fg-muted)]">
                Metric
              </th>
              {data.runs.map((run) => (
                <th
                  key={run.id}
                  className="px-3 py-2 text-right font-medium text-[var(--ui-fg-muted)]"
                  title={run.config.modelId}
                >
                  {runDisplayLabel(run)}
                </th>
              ))}
              <th className="px-3 py-2 text-right font-medium text-[var(--ui-fg-muted)]">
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
                  className="border-b border-[var(--ui-border)]"
                >
                  <td className="px-3 py-2 text-[var(--ui-fg)]">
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
                            : "text-[var(--ui-fg)]"
                        }`}
                      >
                        {formatValue(delta.field, v.value)}
                      </td>
                    );
                  })}
                  <td className="px-3 py-2 text-right text-[var(--ui-fg-muted)]">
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
