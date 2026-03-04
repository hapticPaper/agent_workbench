import type { StateCreator } from "zustand";
import type { AppStore } from "../useAppStore";
import type { Workspace } from "../../../shared/types/models";

export interface WorkspaceSlice {
  activeWorkspaceId: string | null;
  workspaces: Workspace[];
  showWorkspaceMenu: boolean;
  setActiveWorkspace: (id: string | null) => void;
  setWorkspaces: (workspaces: Workspace[]) => void;
  addWorkspace: (workspace: Workspace) => void;
  removeWorkspace: (id: string) => void;
  setShowWorkspaceMenu: (show: boolean) => void;
}

export const createWorkspaceSlice: StateCreator<
  AppStore,
  [],
  [],
  WorkspaceSlice
> = (set) => ({
  activeWorkspaceId: null,
  workspaces: [],
  showWorkspaceMenu: false,
  setActiveWorkspace: (id) =>
    set({ activeWorkspaceId: id, openFiles: [], activeFileId: null, fileTree: [] }),
  setWorkspaces: (workspaces) => set({ workspaces }),
  setShowWorkspaceMenu: (show) => set({ showWorkspaceMenu: show }),
  addWorkspace: (workspace) =>
    set((state) => ({ workspaces: [workspace, ...state.workspaces] })),
  removeWorkspace: (id) =>
    set((state) => ({
      workspaces: state.workspaces.filter((w) => w.id !== id),
      activeWorkspaceId:
        state.activeWorkspaceId === id ? null : state.activeWorkspaceId,
    })),
});
