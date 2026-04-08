import type { StateCreator } from "zustand";
import type { AppStore } from "../useAppStore";
import type {
  AgentRun,
  RunConfig,
  TraceEvent,
  RunMetrics,
} from "../../../shared/types/models";
import { sidecarCall } from "../../lib/sidecar";

// ── Slice ────────────────────────────────────────────────────────────

export interface ExecutionSlice {
  /** Runs currently in progress (keyed by runId). */
  activeRuns: Map<string, AgentRun>;
  /** Completed runs loaded from disk. */
  savedRuns: AgentRun[];
  /** Config from a previous run, used to populate RunConfigPage for re-runs. */
  rerunConfig: RunConfig | null;

  // Mutations
  addRun: (run: AgentRun) => void;
  removeRun: (runId: string) => void;
  appendOutput: (runId: string, chunk: string) => void;
  appendTraceEvent: (runId: string, event: TraceEvent) => void;
  updateMetrics: (runId: string, metrics: Partial<RunMetrics>) => void;
  setRunStatus: (runId: string, status: AgentRun["status"]) => void;
  setQualityRating: (runId: string, rating: number) => void;
  setRunLabel: (runId: string, label: string) => void;
  setRerunConfig: (config: RunConfig | null) => void;

  /** Load completed runs from sidecar storage. */
  loadSavedRuns: (workspaceId?: string) => Promise<void>;
}

export const createExecutionSlice: StateCreator<
  AppStore,
  [],
  [],
  ExecutionSlice
> = (set, get) => ({
  activeRuns: new Map(),
  savedRuns: [],
  rerunConfig: null,

  addRun: (run) =>
    set((state) => {
      const next = new Map(state.activeRuns);
      next.set(run.id, run);
      return { activeRuns: next };
    }),

  removeRun: (runId) =>
    set((state) => {
      const next = new Map(state.activeRuns);
      next.delete(runId);
      return { activeRuns: next };
    }),

  appendOutput: (runId, chunk) =>
    set((state) => {
      const run = state.activeRuns.get(runId);
      if (!run) return {};
      const next = new Map(state.activeRuns);
      next.set(runId, {
        ...run,
        output: {
          ...run.output,
          raw: run.output.raw + chunk,
          chunks: [
            ...run.output.chunks,
            { content: chunk, timestamp: new Date().toISOString() },
          ],
        },
      });
      return { activeRuns: next };
    }),

  appendTraceEvent: (runId, event) =>
    set((state) => {
      const run = state.activeRuns.get(runId);
      if (!run) return {};
      const next = new Map(state.activeRuns);
      next.set(runId, { ...run, trace: [...run.trace, event] });
      return { activeRuns: next };
    }),

  updateMetrics: (runId, metrics) =>
    set((state) => {
      const run = state.activeRuns.get(runId);
      if (!run) return {};
      const next = new Map(state.activeRuns);
      next.set(runId, {
        ...run,
        metrics: { ...run.metrics, ...metrics },
      });
      return { activeRuns: next };
    }),

  setRunStatus: (runId, status) =>
    set((state) => {
      const run = state.activeRuns.get(runId);
      if (!run) return {};
      const next = new Map(state.activeRuns);
      next.set(runId, { ...run, status });
      return { activeRuns: next };
    }),

  setQualityRating: (runId, rating) =>
    set((state) => {
      const run = state.activeRuns.get(runId);
      if (!run) return {};
      const next = new Map(state.activeRuns);
      next.set(runId, { ...run, qualityRating: rating });
      return { activeRuns: next };
    }),

  setRunLabel: (runId, label) => {
    set((state) => {
      const run = state.activeRuns.get(runId);
      if (run) {
        const next = new Map(state.activeRuns);
        next.set(runId, { ...run, label });
        return { activeRuns: next };
      }
      // Also update in savedRuns
      const idx = state.savedRuns.findIndex((r) => r.id === runId);
      if (idx >= 0) {
        const next = [...state.savedRuns];
        next[idx] = { ...next[idx], label };
        return { savedRuns: next };
      }
      return {};
    });
    // Persist to disk
    sidecarCall("updateRunMeta", { runId, label }).catch(() => {});
  },

  setRerunConfig: (config) => set({ rerunConfig: config }),

  loadSavedRuns: async (workspaceId) => {
    try {
      const runs = await sidecarCall<AgentRun[]>("listRuns", { workspaceId });
      set({ savedRuns: runs });
    } catch {
      // Storage not available yet — not fatal
    }
  },
});
