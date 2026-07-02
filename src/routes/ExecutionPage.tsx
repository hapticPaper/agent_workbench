import { useParams, useNavigate } from "react-router";
import { useAppStore } from "../stores/useAppStore";
import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { invoke } from "@tauri-apps/api/core";
import { sidecarCall } from "../lib/sidecar";
import { compileMdx, type MdxCompileResult } from "../lib/mdx";
import { renderRenderedHtml, sanitizeFilename } from "../lib/exportHtml";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { LinkPreviewProvider } from "../components/mdx/MdxLink";
import { LinkPreviewModal } from "../components/viewer/LinkPreviewModal";
import type { AgentRun, TraceEvent } from "../../shared/types/models";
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
  RotateCw,
  FileText,
  Download,
  Pencil,
  Tag,
} from "lucide-react";

// ── Helpers ──────────────────────────────────────────────────────────

/** Extract file outputs from trace events (write_file tool calls). */
interface FileOutput {
  fileName: string;
  filePath: string;
  content: string;
}

function extractFileOutputs(trace: TraceEvent[]): FileOutput[] {
  const files: FileOutput[] = [];
  for (const ev of trace) {
    if (ev.type !== "tool_call") continue;
    const name = ev.name?.toLowerCase() ?? "";
    if (!name.includes("write") && !name.includes("file")) continue;

    const input = ev.input as Record<string, unknown> | undefined;
    if (!input) continue;

    // Common shapes: { path: "...", content: "..." } or { file_path: "...", content: "..." }
    const filePath =
      (input.path as string) ??
      (input.file_path as string) ??
      (input.filePath as string) ??
      "";
    const content =
      (input.content as string) ??
      (input.text as string) ??
      (input.data as string) ??
      "";

    if (!content || !filePath) continue;

    const fileName = filePath.split(/[/\\]/).pop() ?? filePath;
    // Only include MDX/MD files for rendering
    if (/\.(mdx?|txt)$/i.test(fileName) || content.includes("<")) {
      files.push({ fileName, filePath, content });
    }
  }
  return files;
}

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
          <h1 className="text-lg font-semibold text-[var(--ui-fg)]">Runs</h1>
          <button
            onClick={() => navigate("/run")}
            className="flex items-center gap-1.5 rounded bg-[var(--ui-accent)] px-3 py-1.5 text-sm text-white hover:opacity-90"
          >
            <Play className="h-3.5 w-3.5" /> New Run
          </button>
        </div>

        {allRuns.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-sm text-[var(--ui-fg-muted)]">
              No runs yet. Configure and launch one.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {allRuns.map((run) => (
              <button
                key={run.id}
                onClick={() => navigate(`/execution/${run.id}`)}
                className="flex w-full items-center gap-3 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-4 py-3 text-left transition-colors hover:border-[var(--ui-accent)]/50"
              >
                <RunStatusIcon status={run.status} />
                <div className="flex-1 min-w-0">
                  {run.label ? (
                    <div className="flex items-center gap-1.5 text-sm font-medium text-[var(--ui-fg)]">
                      <Tag className="h-3 w-3 shrink-0 text-[var(--ui-accent)]" />
                      {run.label}
                    </div>
                  ) : (
                    <div className="text-sm font-medium text-[var(--ui-fg)]">
                      {run.config.providerId}/{run.config.modelId}
                    </div>
                  )}
                  <div className="mt-0.5 truncate text-xs text-[var(--ui-fg-muted)]">
                    {run.label
                      ? `${run.config.providerId}/${run.config.modelId}`
                      : run.config.prompt || "(skill-only run)"}
                  </div>
                </div>
                <div className="shrink-0 text-right text-xs text-[var(--ui-fg-muted)]">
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

/** Live activity readout while a run is in flight: spinner, the last tool
 * touched, and how fresh the last output/trace activity is. */
function WorkingIndicator({ run }: { run: AgentRun }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const lastChunkTs = run.output.chunks[run.output.chunks.length - 1]?.timestamp;
  const lastTrace = run.trace[run.trace.length - 1];
  const last = [lastChunkTs, lastTrace?.timestamp].filter(Boolean).sort().pop();
  const ageSec =
    last && now !== null
      ? Math.max(0, Math.floor((now - new Date(last).getTime()) / 1000))
      : null;
  const activity =
    ageSec === null
      ? last
        ? ""
        : " · starting…"
      : ageSec < 3
        ? " · active now"
        : ` · last activity ${ageSec}s ago`;

  return (
    <span className="flex items-center gap-1.5 text-xs text-[var(--ui-fg-muted)]">
      <Loader2 className="h-3 w-3 animate-spin text-[var(--ui-accent)]" />
      <span className="truncate">
        working
        {lastTrace?.name ? ` · ${lastTrace.name}` : ""}
        {activity}
      </span>
    </span>
  );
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
      <div className="flex items-center gap-2 p-3 text-xs text-[var(--ui-fg-muted)]">
        <Loader2 className="h-3 w-3 animate-spin" /> Loading changes...
      </div>
    );
  }

  if (changes.length === 0) {
    return (
      <p className="p-3 text-xs text-[var(--ui-fg-muted)]">No file changes detected.</p>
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
            <div key={c.relativePath} className="rounded border border-[var(--ui-border)]">
              <div className="flex items-center gap-2 px-2 py-1.5 text-xs">
                <input
                  type="checkbox"
                  checked={selected.has(c.relativePath)}
                  onChange={() => toggleSelect(c.relativePath)}
                  className="h-3 w-3 cursor-pointer accent-[var(--ui-accent)]"
                />
                <FileDiff className={`h-3 w-3 shrink-0 ${typeColor[c.type]}`} />
                <span className="flex-1 truncate font-mono text-[var(--ui-fg)]">
                  {c.relativePath}
                </span>
                <span className={`shrink-0 ${typeColor[c.type]}`}>{typeLabel[c.type]}</span>
                <button
                  onClick={() => setExpanded(isExpanded ? null : c.relativePath)}
                  className="text-[var(--ui-fg-muted)] hover:text-[var(--ui-fg)]"
                >
                  {isExpanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                </button>
              </div>
              {isExpanded && (
                <div className="border-t border-[var(--ui-border)] bg-[var(--ui-bg-elev)]">
                  {c.originalContent !== null && (
                    <div className="border-b border-[var(--ui-border)] p-2">
                      <div className="mb-1 text-[10px] uppercase text-red-400">Original</div>
                      <pre className="max-h-40 overflow-auto whitespace-pre-wrap font-mono text-[10px] text-[var(--ui-fg-muted)]">
                        {c.originalContent}
                      </pre>
                    </div>
                  )}
                  {c.newContent !== null && (
                    <div className="p-2">
                      <div className="mb-1 text-[10px] uppercase text-green-400">New</div>
                      <pre className="max-h-40 overflow-auto whitespace-pre-wrap font-mono text-[10px] text-[var(--ui-fg-muted)]">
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
        <div className="flex items-center gap-1.5 rounded bg-[var(--ui-success)]/10 px-3 py-2 text-xs text-[var(--ui-success)]">
          <Check className="h-3 w-3" /> {selected.size} file{selected.size !== 1 ? "s" : ""} applied to originals
        </div>
      ) : (
        <button
          onClick={handleMerge}
          disabled={merging || selected.size === 0}
          className="flex items-center justify-center gap-1.5 rounded bg-[var(--ui-accent)] px-3 py-2 text-xs text-white hover:opacity-90 disabled:opacity-40"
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
  const setRunLabel = useAppStore((s) => s.setRunLabel);
  const setRerunConfig = useAppStore((s) => s.setRerunConfig);

  const run = activeRun ?? savedRuns.find((r) => r.id === runId);

  useEffect(() => {
    if (!activeRun && run) {
      addRun(run);
    }
  }, [activeRun, run, addRun]);

  const [editingLabel, setEditingLabel] = useState(false);
  const [labelDraft, setLabelDraft] = useState("");
  const labelInputRef = useRef<HTMLInputElement>(null);

  const [expandedTraces, setExpandedTraces] = useState<Set<string>>(new Set());
  const [responseMode, setResponseMode] = useState<"raw" | "rendered">("raw");
  const [responseMdx, setResponseMdx] = useState<MdxCompileResult>({ Component: null, error: null });
  const [fileMdx, setFileMdx] = useState<MdxCompileResult>({ Component: null, error: null });
  const [compilingResponse, setCompilingResponse] = useState(false);
  const [compilingFile, setCompilingFile] = useState(false);
  const [selectedFileIdx, setSelectedFileIdx] = useState(0);
  const [savingFile, setSavingFile] = useState(false);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [exportingHtml, setExportingHtml] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [followUp, setFollowUp] = useState("");
  const [continuing, setContinuing] = useState(false);
  const [continueError, setContinueError] = useState<string | null>(null);

  const outputRef = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (outputRef.current && responseMode === "raw") {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, [run?.output.raw, responseMode]);

  // Extract file outputs from trace events
  const fileOutputs = useMemo(
    () => (run ? extractFileOutputs(run.trace) : []),
    [run?.trace.length],
  );
  const hasFileOutputs = fileOutputs.length > 0;
  const selectedFile = fileOutputs[selectedFileIdx] ?? null;

  // Compile response MDX
  const compileResponse = useCallback(async (raw: string) => {
    if (!raw.trim()) return;
    setCompilingResponse(true);
    const result = await compileMdx(raw);
    setResponseMdx(result);
    setCompilingResponse(false);
  }, []);

  // Compile file MDX
  const compileFile = useCallback(async (content: string) => {
    if (!content.trim()) return;
    setCompilingFile(true);
    const result = await compileMdx(content);
    setFileMdx(result);
    setCompilingFile(false);
  }, []);

  // Auto-compile response when run completes, and switch to rendered view
  useEffect(() => {
    if (run?.status === "completed" && run.output.raw.trim()) {
      compileResponse(run.output.raw);
      if (!hasFileOutputs) setResponseMode("rendered");
    }
  }, [run?.status, run?.output.raw, compileResponse, hasFileOutputs]);

  // Auto-compile file output when available
  useEffect(() => {
    if (selectedFile) {
      compileFile(selectedFile.content);
    } else {
      setFileMdx({ Component: null, error: null });
    }
  }, [selectedFile?.content, compileFile]);

  // Save file output to user's filesystem
  const handleSaveFile = async () => {
    if (!selectedFile) return;
    // Default save path: workspace root + filename
    const state = useAppStore.getState();
    const workspace = state.workspaces.find((w) => w.id === state.activeWorkspaceId);
    const rootPath = workspace?.settings?.rootPath ?? "";
    const destPath = rootPath
      ? `${rootPath}/${selectedFile.fileName}`
      : selectedFile.fileName;

    setSavingFile(true);
    setSavedPath(null);
    try {
      const result = await sidecarCall<{ ok: boolean; path: string }>("saveOutputFile", {
        content: selectedFile.content,
        destPath,
      });
      setSavedPath(result.path);
    } catch (err) {
      console.error("Failed to save file:", err);
    } finally {
      setSavingFile(false);
    }
  };

  const handleExportHtml = async (
    Component: React.ComponentType | null,
    title: string,
    subtitle: string | undefined,
    defaultName: string,
  ) => {
    if (!Component) return;
    const suggested = `${sanitizeFilename(defaultName)}.html`;
    const destPath = await saveDialog({
      title: "Export rendered output",
      defaultPath: suggested,
      filters: [{ name: "HTML", extensions: ["html"] }],
    });
    if (!destPath) return;

    setExportingHtml(true);
    try {
      const html = await renderRenderedHtml(Component, { title, subtitle });
      await sidecarCall<{ ok: boolean; path: string }>("saveOutputFile", {
        content: html,
        destPath,
      });
    } catch (err) {
      console.error("Failed to export HTML:", err);
    } finally {
      setExportingHtml(false);
    }
  };

  if (!run) {
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 text-[var(--ui-fg-muted)]">
        <p className="text-sm">Run not found.</p>
        <button
          onClick={() => navigate("/execution")}
          className="rounded bg-[var(--ui-accent)] px-4 py-2 text-sm text-white hover:opacity-90"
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

  const handleRerun = () => {
    setRerunConfig(run.config);
    navigate("/run");
  };

  const isActive = run.status === "running" || run.status === "pending";

  const handleContinue = async () => {
    const text = followUp.trim();
    if (!text || continuing) return;
    setContinuing(true);
    setContinueError(null);
    try {
      // API providers need their key again; claude-cli does not.
      let apiKey: string | undefined;
      const secretId = run.config.secretIds?.[0];
      if (secretId) {
        apiKey = await invoke<string>("vault_get_secret_value", { id: secretId });
      }
      await sidecarCall<AgentRun>("continueRun", { runId, prompt: text, apiKey });
      // Flip the stored run back to running; streamed chunks/trace events
      // append to it as they arrive (don't replace output from the RPC
      // response — the separator chunk also streams in, and using both
      // would double it).
      addRun({ ...run, status: "running", completedAt: null });
      setFollowUp("");
      setResponseMode("raw");
    } catch (err) {
      setContinueError(err instanceof Error ? err.message : String(err));
    } finally {
      setContinuing(false);
    }
  };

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
      <div className="flex items-center gap-3 border-b border-[var(--ui-border)] px-4 py-3">
        <button
          onClick={() => navigate("/execution")}
          className="text-[var(--ui-fg-muted)] hover:text-[var(--ui-fg)]"
          title="Back to runs"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 text-sm">
            <span className={statusColor[run.status] ?? ""}>
              {run.status.toUpperCase()}
            </span>
            <span className="text-[var(--ui-fg-muted)]">·</span>
            <span className="text-[var(--ui-fg-muted)]">
              {run.config.providerId}/{run.config.modelId}
            </span>
            {isActive && (
              <>
                <span className="text-[var(--ui-fg-muted)]">·</span>
                <WorkingIndicator run={run} />
              </>
            )}
          </div>
          {/* Editable label */}
          <div className="mt-0.5 flex items-center gap-1.5">
            {editingLabel ? (
              <input
                ref={labelInputRef}
                value={labelDraft}
                onChange={(e) => setLabelDraft(e.target.value)}
                onBlur={() => {
                  setRunLabel(runId, labelDraft.trim());
                  setEditingLabel(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    setRunLabel(runId, labelDraft.trim());
                    setEditingLabel(false);
                  } else if (e.key === "Escape") {
                    setEditingLabel(false);
                  }
                }}
                placeholder="Add a label..."
                className="w-64 rounded border border-[var(--ui-accent)] bg-transparent px-1.5 py-0.5 text-xs text-[var(--ui-fg)] outline-none"
                autoFocus
              />
            ) : (
              <button
                onClick={() => {
                  setLabelDraft(run.label ?? "");
                  setEditingLabel(true);
                }}
                className="flex items-center gap-1 rounded px-1 py-0.5 text-xs text-[var(--ui-fg-muted)] hover:bg-[var(--ui-bg-elev)] hover:text-[var(--ui-fg)]"
                title="Edit label"
              >
                {run.label ? (
                  <>
                    <Tag className="h-3 w-3 text-[var(--ui-accent)]" />
                    <span className="text-[var(--ui-fg)]">{run.label}</span>
                    <Pencil className="h-2.5 w-2.5 opacity-0 group-hover:opacity-100" />
                  </>
                ) : (
                  <>
                    <Tag className="h-3 w-3" />
                    <span className="italic">Add label...</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
        {isActive ? (
          <button
            onClick={handleAbort}
            className="flex items-center gap-1 rounded border border-red-500/30 px-3 py-1 text-sm text-red-400 hover:bg-red-500/10"
          >
            <Square className="h-3 w-3" /> Stop
          </button>
        ) : (
          <button
            onClick={handleRerun}
            className="flex items-center gap-1 rounded border border-[var(--ui-accent)]/30 px-3 py-1 text-sm text-[var(--ui-accent)] hover:bg-[var(--ui-accent)]/10"
          >
            <RotateCw className="h-3 w-3" /> Re-run
          </button>
        )}
      </div>

      {/* Body — content + sidebar */}
      <div className="flex flex-1 overflow-hidden">
        {/* Main content panel */}
        <div className="relative flex flex-1 flex-col overflow-hidden border-r border-[var(--ui-border)]">
          {/* Toolbar */}
          <div className="flex items-center gap-1 border-b border-[var(--ui-border)] px-3 py-1.5">
            {hasFileOutputs ? (
              <>
                <Eye className="h-3 w-3 text-[var(--ui-accent)]" />
                {fileOutputs.length === 1 ? (
                  <span className="truncate text-xs font-medium text-[var(--ui-fg)]">
                    {selectedFile?.fileName}
                  </span>
                ) : (
                  <select
                    value={selectedFileIdx}
                    onChange={(e) => setSelectedFileIdx(Number(e.target.value))}
                    className="truncate rounded bg-transparent text-xs text-[var(--ui-fg)] outline-none"
                    title="Select output file"
                  >
                    {fileOutputs.map((f, i) => (
                      <option key={i} value={i}>{f.fileName}</option>
                    ))}
                  </select>
                )}
                <div className="ml-auto flex items-center gap-1.5">
                  {compilingFile && (
                    <span className="text-[10px] text-[var(--ui-fg-muted)]">Compiling...</span>
                  )}
                  {!compilingFile && fileMdx.error && (
                    <span className="flex items-center gap-1 text-[10px] text-[var(--ui-error)]">
                      <AlertTriangle className="h-3 w-3" /> Render failed
                    </span>
                  )}
                  {savedPath && (
                    <span className="flex items-center gap-1 text-[10px] text-[var(--ui-success)]">
                      <Check className="h-3 w-3" /> Saved
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={handleSaveFile}
                    disabled={savingFile}
                    className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[var(--ui-accent)] hover:bg-[var(--ui-accent)]/10 disabled:opacity-40"
                    title="Save to workspace"
                  >
                    {savingFile ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                    Save
                  </button>
                  {fileMdx.Component && (
                    <button
                      type="button"
                      onClick={() =>
                        handleExportHtml(
                          fileMdx.Component,
                          selectedFile?.fileName ?? "output",
                          `${run.config.providerId}/${run.config.modelId} · ${formatTimestamp(run.startedAt)}`,
                          (selectedFile?.fileName ?? "output").replace(/\.[^/.]+$/, ""),
                        )
                      }
                      disabled={exportingHtml}
                      className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[var(--ui-accent)] hover:bg-[var(--ui-accent)]/10 disabled:opacity-40"
                      title="Export rendered output as standalone HTML"
                    >
                      {exportingHtml ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileText className="h-3 w-3" />}
                      Export HTML
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                <button
                  onClick={() => setResponseMode("raw")}
                  className={`flex items-center gap-1 rounded px-2 py-1 text-xs transition-colors ${
                    responseMode === "raw"
                      ? "bg-[var(--ui-accent)]/10 text-[var(--ui-accent)]"
                      : "text-[var(--ui-fg-muted)] hover:text-[var(--ui-fg)]"
                  }`}
                >
                  <Code className="h-3 w-3" /> Response
                </button>
                {run.output.raw.trim() && (
                  <button
                    onClick={() => setResponseMode("rendered")}
                    className={`flex items-center gap-1 rounded px-2 py-1 text-xs transition-colors ${
                      responseMode === "rendered"
                        ? "bg-[var(--ui-accent)]/10 text-[var(--ui-accent)]"
                        : "text-[var(--ui-fg-muted)] hover:text-[var(--ui-fg)]"
                    }`}
                  >
                    <Eye className="h-3 w-3" /> Rendered
                  </button>
                )}
                {responseMode === "rendered" && responseMdx.Component && (
                  <button
                    type="button"
                    onClick={() =>
                      handleExportHtml(
                        responseMdx.Component,
                        run.label?.trim() || `${run.config.providerId}/${run.config.modelId}`,
                        `${run.config.providerId}/${run.config.modelId} · ${formatTimestamp(run.startedAt)}`,
                        run.label?.trim() || `run-${run.id.slice(0, 8)}`,
                      )
                    }
                    disabled={exportingHtml}
                    className="ml-auto flex items-center gap-1 rounded px-2 py-1 text-xs text-[var(--ui-accent)] hover:bg-[var(--ui-accent)]/10 disabled:opacity-40"
                    title="Export rendered output as standalone HTML"
                  >
                    {exportingHtml ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileText className="h-3 w-3" />}
                    Export HTML
                  </button>
                )}
              </>
            )}
          </div>

          {/* Content area */}
          {hasFileOutputs ? (
            /* File output: rendered MDX, falls back to raw source on error */
            <div className="flex-1 overflow-auto p-4">
              {compilingFile ? (
                <p className="text-sm text-[var(--ui-fg-muted)]">Compiling MDX...</p>
              ) : fileMdx.Component ? (
                <ErrorBoundary>
                  <div className="mdx-prose">
                    <LinkPreviewProvider openInModal={setPreviewUrl}>
                      <fileMdx.Component />
                    </LinkPreviewProvider>
                  </div>
                </ErrorBoundary>
              ) : fileMdx.error ? (
                <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-[var(--ui-fg)]">
                  {selectedFile?.content ?? "No file content"}
                </pre>
              ) : (
                <p className="text-sm text-[var(--ui-fg-muted)]">Waiting for compilation...</p>
              )}
            </div>
          ) : responseMode === "raw" ? (
            /* Streamed response: raw text */
            <pre
              ref={outputRef}
              className="flex-1 overflow-auto whitespace-pre-wrap p-4 font-mono text-sm leading-relaxed text-[var(--ui-fg)]"
            >
              {run.output.raw || (
                <span className="italic text-[var(--ui-fg-muted)]">
                  {isActive ? "Waiting for output..." : "The agent produced no text output. Check the trace for tool call details."}
                </span>
              )}
              {isActive && (
                <span className="animate-pulse text-[var(--ui-accent)]">█</span>
              )}
            </pre>
          ) : (
            /* Streamed response: rendered MDX */
            <div className="flex-1 overflow-auto p-4">
              {compilingResponse ? (
                <p className="text-sm text-[var(--ui-fg-muted)]">Compiling MDX...</p>
              ) : responseMdx.error ? (
                <div className="rounded-lg border border-[var(--ui-error)]/30 bg-[var(--ui-error)]/5 p-4">
                  <p className="mb-2 text-sm font-medium text-[var(--ui-error)]">MDX Compilation Error</p>
                  <pre className="whitespace-pre-wrap font-mono text-xs text-[var(--ui-error)]/80">
                    {responseMdx.error}
                  </pre>
                </div>
              ) : responseMdx.Component ? (
                <ErrorBoundary>
                  <div className="mdx-prose">
                    <LinkPreviewProvider openInModal={setPreviewUrl}>
                      <responseMdx.Component />
                    </LinkPreviewProvider>
                  </div>
                </ErrorBoundary>
              ) : (
                <p className="text-sm text-[var(--ui-fg-muted)]">
                  {isActive ? "Output will compile when the run completes." : "No output to render."}
                </p>
              )}
            </div>
          )}
          {previewUrl && (
            <LinkPreviewModal
              url={previewUrl}
              onClose={() => setPreviewUrl(null)}
            />
          )}
        </div>

        {/* Right sidebar — metrics + trace */}
        <div className="flex w-72 shrink-0 flex-col overflow-hidden">
          {/* Metrics */}
          <div className="border-b border-[var(--ui-border)]">
            <div className="border-b border-[var(--ui-border)] px-4 py-2 text-xs font-medium uppercase tracking-wide text-[var(--ui-fg-muted)]">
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
            <div className="border-b border-[var(--ui-border)]">
              <div className="flex items-center gap-1.5 border-b border-[var(--ui-border)] px-4 py-2 text-xs font-medium uppercase tracking-wide text-[var(--ui-fg-muted)]">
                <GitMerge className="h-3 w-3" /> File Changes
              </div>
              <MergePanel runId={run.id} />
            </div>
          )}

          {/* Trace */}
          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="border-b border-[var(--ui-border)] px-4 py-2 text-xs font-medium uppercase tracking-wide text-[var(--ui-fg-muted)]">
              Trace ({run.trace.length})
            </div>
            <div className="flex-1 overflow-auto">
              {run.trace.length === 0 ? (
                <p className="p-3 text-xs text-[var(--ui-fg-muted)]">
                  No trace events yet
                </p>
              ) : (
                <div className="divide-y divide-[var(--ui-border)]">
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
                    }[ev.type] ?? "text-[var(--ui-fg-muted)]";

                    const hasDetails = ev.input != null || ev.output != null;

                    return (
                      <div key={ev.id} className="px-3 py-2 text-xs">
                        <button
                          onClick={hasDetails ? toggleExpand : undefined}
                          className={`flex w-full items-center gap-1.5 text-left ${hasDetails ? "cursor-pointer" : "cursor-default"}`}
                        >
                          {hasDetails ? (
                            <ChevronDown
                              className={`h-3 w-3 shrink-0 text-[var(--ui-fg-muted)] transition-transform ${
                                isExpanded ? "" : "-rotate-90"
                              }`}
                            />
                          ) : (
                            <ChevronRight className="h-3 w-3 shrink-0 text-[var(--ui-fg-muted)]" />
                          )}
                          {ev.type === "tool_call" || ev.type === "tool_result" ? (
                            <Wrench className={`h-3 w-3 shrink-0 ${typeColor}`} />
                          ) : null}
                          <span className={`font-medium ${typeColor}`}>
                            {ev.type === "tool_call" ? "call" : ev.type === "tool_result" ? "result" : ev.type}
                          </span>
                          {ev.name && (
                            <span className="truncate font-mono text-[var(--ui-fg)]">
                              {ev.name}
                            </span>
                          )}
                          {ev.durationMs > 0 && (
                            <span className="ml-auto shrink-0 text-[var(--ui-fg-muted)]">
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
                                <span className="text-[10px] uppercase text-[var(--ui-fg-muted)]">Input</span>
                                <pre className="mt-0.5 max-h-32 overflow-auto rounded bg-[var(--ui-bg-elev)] p-1.5 font-mono text-[10px] text-[var(--ui-fg-muted)]">
                                  {typeof ev.input === "string" ? ev.input : JSON.stringify(ev.input, null, 2)}
                                </pre>
                              </div>
                            )}
                            {ev.output != null && (
                              <div>
                                <span className="text-[10px] uppercase text-[var(--ui-fg-muted)]">Output</span>
                                <pre className="mt-0.5 max-h-32 overflow-auto rounded bg-[var(--ui-bg-elev)] p-1.5 font-mono text-[10px] text-[var(--ui-fg-muted)]">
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

      {/* Follow-up composer — continue the conversation on a finished run
          (including sessions loaded from disk). */}
      {!isActive && (
        <div className="border-t border-[var(--ui-border)] px-4 py-3">
          {continueError && (
            <p className="mb-2 text-xs text-[var(--ui-error)]">{continueError}</p>
          )}
          <div className="flex items-end gap-2">
            <textarea
              value={followUp}
              onChange={(e) => setFollowUp(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleContinue();
                }
              }}
              placeholder="Follow up — ask for changes or more detail… (Enter to send, Shift+Enter for newline)"
              rows={2}
              className="flex-1 resize-none rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-sm text-[var(--ui-fg)] outline-none placeholder:text-[var(--ui-fg-muted)] focus:border-[var(--ui-accent)]"
            />
            <button
              onClick={handleContinue}
              disabled={continuing || !followUp.trim()}
              className="flex items-center gap-1.5 rounded bg-[var(--ui-accent)] px-4 py-2 text-sm text-white hover:opacity-90 disabled:opacity-40"
            >
              {continuing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              Continue
            </button>
          </div>
        </div>
      )}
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
    <div className="rounded border border-[var(--ui-border)] p-2">
      <div className="flex items-center gap-1 text-[var(--ui-fg-muted)]">
        {icon}
        <span>{label}</span>
      </div>
      <div className="mt-1 font-mono font-medium text-[var(--ui-fg)]">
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
