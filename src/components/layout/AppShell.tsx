import { useEffect, useState } from "react";
import { Outlet } from "react-router";
import { Sidebar } from "./Sidebar";
import { StatusBar } from "./StatusBar";
import { useAppStore } from "../../stores/useAppStore";
import { sidecarCall } from "../../lib/sidecar";
import type { Workspace } from "../../../shared/types/models";

interface AppShellProps {
  sidecarConnected: boolean;
}

export function AppShell({ sidecarConnected }: AppShellProps) {
  const workspaces = useAppStore((s) => s.workspaces);
  const setWorkspaces = useAppStore((s) => s.setWorkspaces);
  const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId);
  const setActiveWorkspace = useAppStore((s) => s.setActiveWorkspace);
  const [loadError, setLoadError] = useState<string | null>(null);

  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId);

  useEffect(() => {
    if (!sidecarConnected) return;
    sidecarCall<Workspace[]>("listWorkspaces")
      .then((ws) => {
        setWorkspaces(ws);
        if (!activeWorkspaceId && ws.length > 0) {
          setActiveWorkspace(ws[0].id);
        }
      })
      .catch((err) => setLoadError(`Failed to load workspaces: ${err}`));
  }, [sidecarConnected, setWorkspaces, activeWorkspaceId, setActiveWorkspace]);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden">
      {loadError && (
        <div className="bg-[var(--color-error)]/10 px-3 py-1.5 text-xs text-[var(--color-error)]">
          {loadError}
        </div>
      )}
      <div className="flex flex-1 overflow-hidden">
        <Sidebar />
        <main className="relative flex-1 overflow-hidden bg-[var(--color-bg-primary)]">
          <Outlet />
        </main>
      </div>
      <StatusBar
        sidecarConnected={sidecarConnected}
        activeWorkspace={activeWorkspace?.name ?? null}
      />
    </div>
  );
}
