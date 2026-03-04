import type { StateCreator } from "zustand";
import type { AppStore } from "../useAppStore";

export interface OpenFile {
  id: string;
  path: string;
  content: string;
  isDirty: boolean;
}

export interface FileTreeNode {
  name: string;
  path: string;
  type: "file" | "directory";
  children?: FileTreeNode[];
}

export interface AuthoringSlice {
  openFiles: OpenFile[];
  activeFileId: string | null;
  fileTree: FileTreeNode[];
  setActiveFile: (id: string | null) => void;
  setFileTree: (tree: FileTreeNode[]) => void;
  openFile: (file: OpenFile) => void;
  closeFile: (id: string) => void;
  updateFileContent: (id: string, content: string) => void;
}

export const createAuthoringSlice: StateCreator<
  AppStore,
  [],
  [],
  AuthoringSlice
> = (set) => ({
  openFiles: [],
  activeFileId: null,
  fileTree: [],
  setActiveFile: (id) => set({ activeFileId: id }),
  setFileTree: (tree) => set({ fileTree: tree }),
  openFile: (file) =>
    set((state) => ({
      openFiles: [...state.openFiles.filter((f) => f.id !== file.id), file],
      activeFileId: file.id,
    })),
  closeFile: (id) =>
    set((state) => ({
      openFiles: state.openFiles.filter((f) => f.id !== id),
      activeFileId:
        state.activeFileId === id
          ? state.openFiles.find((f) => f.id !== id)?.id ?? null
          : state.activeFileId,
    })),
  updateFileContent: (id, content) =>
    set((state) => ({
      openFiles: state.openFiles.map((f) =>
        f.id === id ? { ...f, content, isDirty: true } : f,
      ),
    })),
});
