interface StatusBarProps {
  sidecarConnected: boolean;
  activeWorkspace: string | null;
}

export function StatusBar({
  sidecarConnected,
  activeWorkspace,
}: StatusBarProps) {
  return (
    <footer className="flex h-6 items-center gap-4 border-t border-[var(--color-border)] bg-[var(--color-bg-secondary)] px-3 text-xs text-[var(--color-text-muted)]">
      <span className="flex items-center gap-1.5">
        <span
          className={`inline-block h-1.5 w-1.5 rounded-full ${
            sidecarConnected
              ? "bg-[var(--color-success)]"
              : "bg-[var(--color-error)]"
          }`}
        />
        {sidecarConnected ? "Connected" : "Disconnected"}
      </span>
      {activeWorkspace && (
        <span className="text-[var(--color-text-secondary)]">
          {activeWorkspace}
        </span>
      )}
    </footer>
  );
}
