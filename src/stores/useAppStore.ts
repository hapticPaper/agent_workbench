import { create } from "zustand";
import { devtools, persist } from "zustand/middleware";
import type { WorkspaceSlice } from "./slices/workspaceSlice";
import type { AuthoringSlice } from "./slices/authoringSlice";
import type { ExecutionSlice } from "./slices/executionSlice";
import type { ComparisonSlice } from "./slices/comparisonSlice";
import type { SettingsSlice } from "./slices/settingsSlice";
import { createWorkspaceSlice } from "./slices/workspaceSlice";
import { createAuthoringSlice } from "./slices/authoringSlice";
import { createExecutionSlice } from "./slices/executionSlice";
import { createComparisonSlice } from "./slices/comparisonSlice";
import { createSettingsSlice } from "./slices/settingsSlice";

export type AppStore = WorkspaceSlice &
  AuthoringSlice &
  ExecutionSlice &
  ComparisonSlice &
  SettingsSlice;

export const useAppStore = create<AppStore>()(
  devtools(
    persist(
      (...args) => ({
        ...createWorkspaceSlice(...args),
        ...createAuthoringSlice(...args),
        ...createExecutionSlice(...args),
        ...createComparisonSlice(...args),
        ...createSettingsSlice(...args),
      }),
      {
        name: "agent-workbench-prefs",
        // Persist only durable user preferences. Workspaces, runs,
        // adapters, etc. are loaded from the sidecar/disk on boot.
        partialize: (state) => ({
          preferences: state.preferences,
          guardianConfig: state.guardianConfig,
        }),
      },
    ),
    { name: "AgentWorkbench" },
  ),
);
