import { useEffect, useState } from "react";
import { open as shellOpen } from "@tauri-apps/plugin-shell";
import { X, ExternalLink, Copy, Check } from "lucide-react";

interface LinkPreviewModalProps {
  url: string;
  onClose: () => void;
}

export function LinkPreviewModal({ url, onClose }: LinkPreviewModalProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard unavailable — silently ignore
    }
  };

  const openExternal = () => {
    shellOpen(url).catch(() => {
      // shell plugin not available — silently ignore
    });
  };

  return (
    <div
      className="absolute inset-0 z-30 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="relative flex h-full w-full flex-col overflow-hidden rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-[var(--ui-border)] bg-[var(--ui-bg-elev)] px-3 py-2">
          <span
            className="truncate font-mono text-xs text-[var(--ui-fg-muted)]"
            title={url}
          >
            {url}
          </span>
          <div className="ml-auto flex items-center gap-1">
            <button
              onClick={copy}
              title="Copy URL"
              className="flex items-center gap-1 rounded px-2 py-1 text-xs text-[var(--ui-fg-muted)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-fg)]"
            >
              {copied ? (
                <Check className="h-3 w-3" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </button>
            <button
              onClick={openExternal}
              title="Open in browser"
              className="flex items-center gap-1 rounded px-2 py-1 text-xs text-[var(--ui-fg-muted)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-fg)]"
            >
              <ExternalLink className="h-3 w-3" />
            </button>
            <button
              onClick={onClose}
              title="Close (Esc)"
              className="flex items-center gap-1 rounded px-2 py-1 text-xs text-[var(--ui-fg-muted)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-fg)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        <iframe
          src={url}
          className="flex-1 bg-white"
          sandbox="allow-scripts allow-forms allow-same-origin allow-popups"
          referrerPolicy="no-referrer"
        />
      </div>
    </div>
  );
}
