import type { StateCreator } from "zustand";
import type { AppStore } from "../useAppStore";
import type {
  ComparisonSession,
  AgentRun,
} from "../../../shared/types/models";

export type ComparisonViewMode = "rendered" | "diff" | "traces" | "metrics";

export interface DiffChange {
  type: "equal" | "add" | "remove";
  lines: string[];
  oldStart: number;
  newStart: number;
}

export interface DiffResult {
  changes: DiffChange[];
  stats: { added: number; removed: number; unchanged: number };
}

export interface MetricsDelta {
  field: string;
  label: string;
  values: Array<{ runId: string; value: number }>;
  delta: number;
  deltaPercent: number | null;
  preference: "lower_better" | "higher_better" | "neutral";
}

export interface ComparisonData {
  runs: AgentRun[];
  diffs: Record<string, DiffResult>;
  metrics: {
    deltas: MetricsDelta[];
    summary: {
      cheapestRunId: string | null;
      fastestRunId: string | null;
      fewestToolCallsRunId: string | null;
      fewestGuardianFlagsRunId: string | null;
    };
  };
}

export interface ComparisonSlice {
  sessions: ComparisonSession[];
  activeSessionId: string | null;
  selectedRunIds: string[];
  viewMode: ComparisonViewMode;
  comparisonData: ComparisonData | null;
  comparisonLoading: boolean;
  savedRuns: AgentRun[];
  setActiveSession: (id: string | null) => void;
  addSession: (session: ComparisonSession) => void;
  removeSession: (id: string) => void;
  setSelectedRunIds: (ids: string[]) => void;
  setViewMode: (mode: ComparisonViewMode) => void;
  setComparisonData: (data: ComparisonData | null) => void;
  setComparisonLoading: (loading: boolean) => void;
  setSavedRuns: (runs: AgentRun[]) => void;
}

export const createComparisonSlice: StateCreator<
  AppStore,
  [],
  [],
  ComparisonSlice
> = (set) => ({
  sessions: [],
  activeSessionId: null,
  selectedRunIds: [],
  viewMode: "rendered",
  comparisonData: null,
  comparisonLoading: false,
  savedRuns: [],
  setActiveSession: (id) => set({ activeSessionId: id }),
  addSession: (session) =>
    set((state) => ({ sessions: [...state.sessions, session] })),
  removeSession: (id) =>
    set((state) => ({
      sessions: state.sessions.filter((s) => s.id !== id),
      activeSessionId:
        state.activeSessionId === id ? null : state.activeSessionId,
    })),
  setSelectedRunIds: (ids) => set({ selectedRunIds: ids }),
  setViewMode: (mode) => set({ viewMode: mode }),
  setComparisonData: (data) => set({ comparisonData: data }),
  setComparisonLoading: (loading) => set({ comparisonLoading: loading }),
  setSavedRuns: (runs) => set({ savedRuns: runs }),
});
