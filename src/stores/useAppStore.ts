import { create } from "zustand";
import { devtools } from "zustand/middleware";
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
    (...args) => ({
      ...createWorkspaceSlice(...args),
      ...createAuthoringSlice(...args),
      ...createExecutionSlice(...args),
      ...createComparisonSlice(...args),
      ...createSettingsSlice(...args),
    }),
    { name: "AgentWorkbench" },
  ),
);
