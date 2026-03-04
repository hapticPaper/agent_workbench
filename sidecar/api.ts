/**
 * Shared API type definitions for the sidecar RPC interface.
 * Both the sidecar and the frontend reference these types.
 */

export interface SidecarAPI {
  ping(): Promise<{ pong: true; timestamp: string; version: string }>;
  listWorkspaces(): Promise<WorkspaceSummary[]>;
  listRuns(params: { workspaceId: string }): Promise<RunSummary[]>;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  createdAt: string;
}

export interface RunSummary {
  id: string;
  workspaceId: string;
  status: "pending" | "running" | "completed" | "failed" | "aborted";
  createdAt: string;
}
