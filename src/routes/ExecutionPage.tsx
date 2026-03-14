import { useParams, useNavigate } from "react-router";
import { useAppStore } from "../stores/useAppStore";
import { useState, useEffect, useRef, useCallback } from "react";
import { sidecarCall } from "../lib/sidecar";
import { compileMdx, type MdxCompileResult } from "../lib/mdx";
import type { AgentRun } from "../../shared/types/models";
import {
  Square,
  Clock,
  Coins,
  Cpu,
  ShieldAlert,
  ChevronRight,
  ChevronDown,
  Wrench,
  ArrowLeft,
  Code,
  Eye,
  CheckCircle2,
  AlertTriangle,
  Play,
  Loader2,
  XCircle,
  Ban,
  GitMerge,
  FileDiff,
  Check,
} from "lucide-react";

// ── Runs list (shown when no runId is selected) ──────────────────────

function RunsList() {
  const navigate = useNavigate();
  const activeRuns = useAppStore((s) => s.activeRuns);
  const savedRuns = useAppStore((s) => s.savedRuns);

  const allRuns: AgentRun[] = [
    ...Array.from(activeRuns.values()),
    ...savedRuns.filter((r) => !activeRuns.has(r.id)),
  ].sort((a, b) => b.startedAt.localeCompare(a.startedAt));

  return (
    <div className="absolute inset-0 overflow-auto">
      <div className="mx-auto max-w-2xl p-6">
        <div className="mb-4 flex items-center justify-between">
          <h1 className="text-lg font-semibold text-[var(--color-text)]">Runs</h1>
          <button
            onClick={() => navigate("/run")}
            className="flex items-center gap-1.5 rounded bg-[var(--color-accent)] px-3 py-1.5 text-sm text-white hover:opacity-90"
          >
            <Play className="h-3.5 w-3.5" /> New Run
          </button>
        </div>

        {allRuns.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-sm text-[var(--color-text-muted)]">
              No runs yet. Configure and launch one.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {allRuns.map((run) => (
              <button
                key={run.id}
                onClick={() => navigate(`/execution/${run.id}`)}
                className="flex w-full items-center gap-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-primary)] px-4 py-3 text-left transition-colors hover:border-[var(--color-accent)]/50"
              >
                <RunStatusIcon status={run.status} />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium text-[var(--color-text)]">
                    {run.config.providerId}/{run.config.modelId}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-[var(--color-text-muted)]">
                    {run.config.prompt || "(skill-only run)"}
                  </div>
                </div>
                <div className="shrink-0 text-right text-xs text-[var(--color-text-muted)]">
                  <div>{formatTimestamp(run.startedAt)}</div>
                  {run.metrics.totalTokens > 0 && (
                    <div className="mt-0.5 font-mono">
                      {run.metrics.totalTokens.toLocaleString()} tok
                    </div>
                  )}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function RunStatusIcon({ status }: { status: AgentRun["status"] }) {
  switch (status) {
    case "running":
      return <Loader2 className="h-4 w-4 shrink-0 animate-spin text-blue-400" />;
    case "completed":
      return <CheckCircle2 className="h-4 w-4 shrink-0 text-green-400" />;
    case "failed":
      return <XCircle className="h-4 w-4 shrink-0 text-red-400" />;
    case "aborted":
      return <Ban className="h-4 w-4 shrink-0 text-gray-400" />;
    default:
      return <Clock className="h-4 w-4 shrink-0 text-yellow-400" />;
  }
}

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();

  if (diffMs < 60_000) return "just now";
  if (diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)}m ago`;
  if (diffMs < 86_400_000) return `${Math.floor(diffMs / 3_600_000)}h ago`;
  return d.toLocaleDateString();
}

// ── Merge panel (in-place runs) ───────────────────────────────────────

interface FileChange {
  relativePath: string;
  originalPath: string;
  type: "modified" | "added" | "deleted";
  originalContent: string | null;
  newContent: string | null;
}

function MergePanel({ runId }: { runId: string }) {
  const [changes, setChanges] = useState<FileChange[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [merging, setMerging] = useState(false);
  const [merged, setMerged] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  useEffect(() => {
    sidecarCall<FileChange[]>("runGetChanges", { runId })
      .then((c) => {
        setChanges(c);
        setSelected(new Set(c.map((f) => f.relativePath)));
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [runId]);

  const toggleSelect = (rel: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(rel)) next.delete(rel);
      else next.add(rel);
      return next;
    });
  };

  const handleMerge = async () => {
    if (selected.size === 0) return;
    setMerging(true);
    try {
      await sidecarCall("runApplyChanges", { runId, relativePaths: Array.from(selected) });
      setMerged(true);
    } catch (err) {
      console.error("Merge failed:", err);
    } finally {
      setMerging(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 p-3 text-xs text-[var(--color-text-muted)]">
        <Loader2 className="h-3 w-3 animate-spin" /> Loading changes...
      </div>
    );
  }

  if (changes.length === 0) {
    return (
      <p className="p-3 text-xs text-[var(--color-text-muted)]">No file changes detected.</p>
    );
  }

  const typeColor = { modified: "text-yellow-400", added: "text-green-400", deleted: "text-red-400" };
  const typeLabel = { modified: "modified", added: "added", deleted: "deleted" };

  return (
    <div className="flex flex-col gap-2 p-3">
      <div className="space-y-1">
        {changes.map((c) => {
          const isExpanded = expanded === c.relativePath;
          return (
            <div key={c.relativePath} className="rounded border border-[var(--color-border)]">
              <div className="flex items-center gap-2 px-2 py-1.5 text-xs">
                <input
                  type="checkbox"
                  checked={selected.has(c.relativePath)}
                  onChange={() => toggleSelect(c.relativePath)}
                  className="h-3 w-3 cursor-pointer accent-[var(--color-accent)]"
                />
                <FileDiff className={`h-3 w-3 shrink-0 ${typeColor[c.type]}`} />
                <span className="flex-1 truncate font-mono text-[var(--color-text)]">
                  {c.relativePath}
                </span>
                <span className={`shrink-0 ${typeColor[c.type]}`}>{typeLabel[c.type]}</span>
                <button
                  onClick={() => setExpanded(isExpanded ? null : c.relativePath)}
                  className="text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                >
                  {isExpanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                </button>
              </div>
              {isExpanded && (
                <div className="border-t border-[var(--color-border)] bg-[var(--color-bg-secondary)]">
                  {c.originalContent !== null && (
                    <div className="border-b border-[var(--color-border)] p-2">
                      <div className="mb-1 text-[10px] uppercase text-red-400">Original</div>
                      <pre className="max-h-40 overflow-auto whitespace-pre-wrap font-mono text-[10px] text-[var(--color-text-muted)]">
                        {c.originalContent}
                      </pre>
                    </div>
                  )}
                  {c.newContent !== null && (
                    <div className="p-2">
                      <div className="mb-1 text-[10px] uppercase text-green-400">New</div>
                      <pre className="max-h-40 overflow-auto whitespace-pre-wrap font-mono text-[10px] text-[var(--color-text)]">
                        {c.newContent}
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {merged ? (
        <div className="flex items-center gap-1.5 rounded bg-[var(--color-success)]/10 px-3 py-2 text-xs text-[var(--color-success)]">
          <Check className="h-3 w-3" /> {selected.size} file{selected.size !== 1 ? "s" : ""} applied to originals
        </div>
      ) : (
        <button
          onClick={handleMerge}
          disabled={merging || selected.size === 0}
          className="flex items-center justify-center gap-1.5 rounded bg-[var(--color-accent)] px-3 py-2 text-xs text-white hover:opacity-90 disabled:opacity-40"
        >
          {merging ? <Loader2 className="h-3 w-3 animate-spin" /> : <GitMerge className="h-3 w-3" />}
          Apply {selected.size} change{selected.size !== 1 ? "s" : ""} to originals
        </button>
      )}
    </div>
  );
}

// ── Run detail view ──────────────────────────────────────────────────

function RunDetail({ runId }: { runId: string }) {
  const navigate = useNavigate();
  const activeRun = useAppStore((s) => s.activeRuns.get(runId));
  const savedRuns = useAppStore((s) => s.savedRuns);
  const addRun = useAppStore((s) => s.addRun);

  // Try active runs first, fall back to saved runs
  const run = activeRun ?? savedRuns.find((r) => r.id === runId);

  // If it's a saved run not in activeRuns, load it there for consistent access
  useEffect(() => {
    if (!activeRun && run) {
      addRun(run);
    }
  }, [activeRun, run, addRun]);

  const [expandedTraces, setExpandedTraces] = useState<Set<string>>(new Set());
  const [outputMode, setOutputMode] = useState<"raw" | "rendered">("raw");
  const [mdxResult, setMdxResult] = useState<MdxCompileResult>({ Component: null, error: null });
  const [compiling, setCompiling] = useState(false);

  const outputRef = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (outputRef.current && outputMode === "raw") {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, [run?.output.raw, outputMode]);

  const compileOutput = useCallback(async (raw: string) => {
    if (!raw.trim()) return;
    setCompiling(true);
    const result = await compileMdx(raw);
    setMdxResult(result);
    setCompiling(false);
  }, []);

  useEffect(() => {
    if (run?.status === "completed" && run.output.raw.trim()) {
      compileOutput(run.output.raw);
    }
  }, [run?.status, run?.output.raw, compileOutput]);

  useEffect(() => {
    if (outputMode === "rendered" && run?.output.raw.trim() && !mdxResult.Component && !mdxResult.error) {
      compileOutput(run.output.raw);
    }
  }, [outputMode, run?.output.raw, mdxResult, compileOutput]);

  if (!run) {
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 text-[var(--color-text-muted)]">
        <p className="text-sm">Run not found.</p>
        <button
          onClick={() => navigate("/execution")}
          className="rounded bg-[var(--color-accent)] px-4 py-2 text-sm text-white hover:opacity-90"
        >
          Back to Runs
        </button>
      </div>
    );
  }

  const handleAbort = async () => {
    try {
      await sidecarCall("abortRun", { runId });
    } catch (err) {
      console.error("Failed to abort run:", err);
    }
  };

  const isActive = run.status === "running" || run.status === "pending";

  const statusColor: Record<string, string> = {
    pending: "text-yellow-400",
    running: "text-blue-400",
    completed: "text-green-400",
    failed: "text-red-400",
    aborted: "text-gray-400",
  };

  return (
    <div className="absolute inset-0 flex flex-col overflow-hidden">
      {/* Header */}
      <div className="flex items-center gap-3 border-b border-[var(--color-border)] px-4 py-3">
        <button
          onClick={() => navigate("/execution")}
          className="text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
        <div className="flex-1">
          <div className="flex items-center gap-2 text-sm">
            <span className={statusColor[run.status] ?? ""}>
              {run.status.toUpperCase()}
            </span>
            <span className="text-[var(--color-text-muted)]">·</span>
            <span className="text-[var(--color-text-muted)]">
              {run.config.providerId}/{run.config.modelId}
            </span>
          </div>
        </div>
        {isActive && (
          <button
            onClick={handleAbort}
            className="flex items-center gap-1 rounded border border-red-500/30 px-3 py-1 text-sm text-red-400 hover:bg-red-500/10"
          >
            <Square className="h-3 w-3" /> Stop
          </button>
        )}
      </div>

      {/* Body — output + sidebar */}
      <div className="flex flex-1 overflow-hidden">
        {/* Output panel */}
        <div className="flex flex-1 flex-col overflow-hidden border-r border-[var(--color-border)]">
          {/* Output tab bar */}
          <div className="flex items-center gap-1 border-b border-[var(--color-border)] px-3 py-1.5">
            <button
              onClick={() => setOutputMode("raw")}
              className={`flex items-center gap-1 rounded px-2 py-1 text-xs transition-colors ${
                outputMode === "raw"
                  ? "bg-[var(--color-accent)]/10 text-[var(--color-accent)]"
                  : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
              }`}
            >
              <Code className="h-3 w-3" /> Raw
            </button>
            <button
              onClick={() => setOutputMode("rendered")}
              className={`flex items-center gap-1 rounded px-2 py-1 text-xs transition-colors ${
                outputMode === "rendered"
                  ? "bg-[var(--color-accent)]/10 text-[var(--color-accent)]"
                  : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
              }`}
            >
              <Eye className="h-3 w-3" /> Rendered
            </button>

            <div className="ml-auto flex items-center gap-1.5">
              {compiling && (
                <span className="text-[10px] text-[var(--color-text-muted)]">Compiling...</span>
              )}
              {!compiling && mdxResult.Component && (
                <span className="flex items-center gap-1 text-[10px] text-[var(--color-success)]">
                  <CheckCircle2 className="h-3 w-3" /> MDX
                </span>
              )}
              {!compiling && mdxResult.error && (
                <span className="flex items-center gap-1 text-[10px] text-[var(--color-error)]">
                  <AlertTriangle className="h-3 w-3" /> MDX Error
                </span>
              )}
            </div>
          </div>

          {/* Output content */}
          {outputMode === "raw" ? (
            <pre
              ref={outputRef}
              className="flex-1 overflow-auto whitespace-pre-wrap p-4 font-mono text-sm leading-relaxed text-[var(--color-text)]"
            >
              {run.output.raw || (
                <span className="text-[var(--color-text-muted)]">
                  {isActive ? "Waiting for output..." : "No output"}
                </span>
              )}
              {isActive && (
                <span className="animate-pulse text-[var(--color-accent)]">
                  █
                </span>
              )}
            </pre>
          ) : (
            <div className="flex-1 overflow-auto p-4">
              {compiling ? (
                <p className="text-sm text-[var(--color-text-muted)]">Compiling MDX...</p>
              ) : mdxResult.error ? (
                <div className="rounded-lg border border-[var(--color-error)]/30 bg-[var(--color-error)]/5 p-4">
                  <p className="mb-2 text-sm font-medium text-[var(--color-error)]">
                    MDX Compilation Error
                  </p>
                  <pre className="whitespace-pre-wrap font-mono text-xs text-[var(--color-error)]/80">
                    {mdxResult.error}
                  </pre>
                </div>
              ) : mdxResult.Component ? (
                <div className="prose prose-invert max-w-none text-sm text-[var(--color-text)]">
                  <mdxResult.Component />
                </div>
              ) : (
                <p className="text-sm text-[var(--color-text-muted)]">
                  {run.output.raw
                    ? "Compile the output to see the rendered MDX."
                    : isActive
                      ? "Output will compile when the run completes."
                      : "No output to render."}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Right sidebar — metrics + trace */}
        <div className="flex w-72 flex-col overflow-hidden">
          {/* Metrics */}
          <div className="border-b border-[var(--color-border)]">
            <div className="border-b border-[var(--color-border)] px-4 py-2 text-xs font-medium uppercase tracking-wide text-[var(--color-text-muted)]">
              Metrics
            </div>
            <div className="grid grid-cols-2 gap-2 p-3 text-xs">
              <MetricCard
                icon={<Cpu className="h-3 w-3" />}
                label="Tokens"
                value={run.metrics.totalTokens.toLocaleString()}
              />
              <MetricCard
                icon={<Coins className="h-3 w-3" />}
                label="Cost"
                value={`$${run.metrics.estimatedCostUsd.toFixed(4)}`}
              />
              <MetricCard
                icon={<Clock className="h-3 w-3" />}
                label="Time"
                value={formatDuration(run.metrics.wallTimeMs)}
              />
              <MetricCard
                icon={<Wrench className="h-3 w-3" />}
                label="Tool Calls"
                value={String(run.metrics.toolCallCount)}
              />
              <MetricCard
                icon={<ShieldAlert className="h-3 w-3" />}
                label="Flags"
                value={String(run.metrics.guardianFlagCount)}
              />
            </div>
          </div>

          {/* In-place merge panel */}
          {run.config.inplace && run.status === "completed" && (
            <div className="border-b border-[var(--color-border)]">
              <div className="flex items-center gap-1.5 border-b border-[var(--color-border)] px-4 py-2 text-xs font-medium uppercase tracking-wide text-[var(--color-text-muted)]">
                <GitMerge className="h-3 w-3" /> File Changes
              </div>
              <MergePanel runId={run.id} />
            </div>
          )}

          {/* Trace */}
          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="border-b border-[var(--color-border)] px-4 py-2 text-xs font-medium uppercase tracking-wide text-[var(--color-text-muted)]">
              Trace ({run.trace.length})
            </div>
            <div className="flex-1 overflow-auto">
              {run.trace.length === 0 ? (
                <p className="p-3 text-xs text-[var(--color-text-muted)]">
                  No trace events yet
                </p>
              ) : (
                <div className="divide-y divide-[var(--color-border)]">
                  {run.trace.map((ev) => {
                    const isExpanded = expandedTraces.has(ev.id);
                    const toggleExpand = () => {
                      const next = new Set(expandedTraces);
                      if (isExpanded) next.delete(ev.id);
                      else next.add(ev.id);
                      setExpandedTraces(next);
                    };

                    const typeColor = {
                      tool_call: "text-blue-400",
                      tool_result: "text-green-400",
                      error: "text-red-400",
                      thinking: "text-purple-400",
                      guardian_flag: "text-yellow-400",
                    }[ev.type] ?? "text-[var(--color-text-muted)]";

                    const hasDetails = ev.input != null || ev.output != null;

                    return (
                      <div key={ev.id} className="px-3 py-2 text-xs">
                        <button
                          onClick={hasDetails ? toggleExpand : undefined}
                          className={`flex w-full items-center gap-1.5 text-left ${hasDetails ? "cursor-pointer" : "cursor-default"}`}
                        >
                          {hasDetails ? (
                            <ChevronDown
                              className={`h-3 w-3 shrink-0 text-[var(--color-text-muted)] transition-transform ${
                                isExpanded ? "" : "-rotate-90"
                              }`}
                            />
                          ) : (
                            <ChevronRight className="h-3 w-3 shrink-0 text-[var(--color-text-muted)]" />
                          )}
                          {ev.type === "tool_call" || ev.type === "tool_result" ? (
                            <Wrench className={`h-3 w-3 shrink-0 ${typeColor}`} />
                          ) : null}
                          <span className={`font-medium ${typeColor}`}>
                            {ev.type === "tool_call" ? "call" : ev.type === "tool_result" ? "result" : ev.type}
                          </span>
                          {ev.name && (
                            <span className="truncate font-mono text-[var(--color-text)]">
                              {ev.name}
                            </span>
                          )}
                          {ev.durationMs > 0 && (
                            <span className="ml-auto shrink-0 text-[var(--color-text-muted)]">
                              {ev.durationMs < 1000
                                ? `${ev.durationMs}ms`
                                : `${(ev.durationMs / 1000).toFixed(1)}s`}
                            </span>
                          )}
                        </button>

                        {isExpanded && (
                          <div className="mt-1.5 space-y-1 pl-4">
                            {ev.input != null && (
                              <div>
                                <span className="text-[10px] uppercase text-[var(--color-text-muted)]">Input</span>
                                <pre className="mt-0.5 max-h-32 overflow-auto rounded bg-[var(--color-bg-secondary)] p-1.5 font-mono text-[10px] text-[var(--color-text-muted)]">
                                  {typeof ev.input === "string" ? ev.input : JSON.stringify(ev.input, null, 2)}
                                </pre>
                              </div>
                            )}
                            {ev.output != null && (
                              <div>
                                <span className="text-[10px] uppercase text-[var(--color-text-muted)]">Output</span>
                                <pre className="mt-0.5 max-h-32 overflow-auto rounded bg-[var(--color-bg-secondary)] p-1.5 font-mono text-[10px] text-[var(--color-text-muted)]">
                                  {typeof ev.output === "string" ? ev.output : JSON.stringify(ev.output, null, 2)}
                                </pre>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Page router ──────────────────────────────────────────────────────

export function ExecutionPage() {
  const { runId } = useParams<{ runId: string }>();
  return runId ? <RunDetail runId={runId} /> : <RunsList />;
}

// ── Shared components ────────────────────────────────────────────────

function MetricCard({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded border border-[var(--color-border)] p-2">
      <div className="flex items-center gap-1 text-[var(--color-text-muted)]">
        {icon}
        <span>{label}</span>
      </div>
      <div className="mt-1 font-mono font-medium text-[var(--color-text)]">
        {value}
      </div>
    </div>
  );
}

function formatDuration(ms: number): string {
  if (ms === 0) return "—";
  if (ms < 1000) return `${ms}ms`;
  const secs = ms / 1000;
  if (secs < 60) return `${secs.toFixed(1)}s`;
  const mins = Math.floor(secs / 60);
  const remainSecs = Math.round(secs % 60);
  return `${mins}m ${remainSecs}s`;
}
