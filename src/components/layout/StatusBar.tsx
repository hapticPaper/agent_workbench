interface StatusBarProps {
  sidecarConnected: boolean;
  activeWorkspace: string | null;
}

export function StatusBar({
  sidecarConnected,
  activeWorkspace,
}: StatusBarProps) {
  return (
    <footer className="flex h-6 items-center gap-4 border-t border-[var(--ui-border)] bg-[var(--ui-bg-elev)] px-3 text-xs text-[var(--ui-fg-muted)]">
      <span className="flex items-center gap-1.5">
        <span
          className={`inline-block h-1.5 w-1.5 rounded-full ${
            sidecarConnected
              ? "bg-[var(--ui-success)]"
              : "bg-[var(--ui-error)]"
          }`}
        />
        {sidecarConnected ? "Connected" : "Disconnected"}
      </span>
      {activeWorkspace && (
        <span className="text-[var(--ui-fg-secondary)]">
          {activeWorkspace}
        </span>
      )}
    </footer>
  );
}
