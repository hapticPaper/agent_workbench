import { useState, useEffect } from "react";
import { compileMdx, type MdxCompileResult } from "../../lib/mdx";
import { Code, Eye, AlertTriangle, Sun, Moon, Monitor } from "lucide-react";
import { useAppStore } from "../../stores/useAppStore";
import type { ThemeMode } from "../../stores/slices/settingsSlice";
import { LinkPreviewProvider } from "../mdx/MdxLink";
import { LinkPreviewModal } from "./LinkPreviewModal";

interface MdxViewerProps {
  source: string;
}

export function MdxViewer({ source }: MdxViewerProps) {
  const [mode, setMode] = useState<"rendered" | "source">("rendered");
  const [result, setResult] = useState<MdxCompileResult>({
    Component: null,
    error: null,
  });
  const [compiling, setCompiling] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const contentMode = useAppStore((s) => s.preferences.contentMode);
  const setPreferences = useAppStore((s) => s.setPreferences);

  useEffect(() => {
    if (!source.trim()) {
      setResult({ Component: null, error: null });
      return;
    }

    setCompiling(true);
    compileMdx(source)
      .then(setResult)
      .finally(() => setCompiling(false));
  }, [source]);

  return (
    <div className="flex h-full flex-col">
      {/* Tab + content-mode bar — chrome, --ui-* tokens. */}
      <div className="flex items-center gap-1 border-b border-[var(--ui-border)] px-3 py-1">
        <button
          onClick={() => setMode("rendered")}
          className={`flex items-center gap-1 rounded px-2 py-1 text-xs ${
            mode === "rendered"
              ? "bg-[var(--ui-accent)]/10 text-[var(--ui-accent)]"
              : "text-[var(--ui-fg-muted)] hover:text-[var(--ui-fg)]"
          }`}
        >
          <Eye className="h-3 w-3" /> Rendered
        </button>
        <button
          onClick={() => setMode("source")}
          className={`flex items-center gap-1 rounded px-2 py-1 text-xs ${
            mode === "source"
              ? "bg-[var(--ui-accent)]/10 text-[var(--ui-accent)]"
              : "text-[var(--ui-fg-muted)] hover:text-[var(--ui-fg)]"
          }`}
        >
          <Code className="h-3 w-3" /> Source
        </button>

        {compiling && (
          <span className="ml-2 text-xs text-[var(--ui-fg-muted)]">
            Compiling...
          </span>
        )}

        {mode === "rendered" && (
          <ContentModeToggle
            value={contentMode}
            onChange={(m) => setPreferences({ contentMode: m })}
          />
        )}
      </div>

      {/* Rendered content sits in a content-themed surface — chrome
       * stays --ui-*, the document below uses --content-*. */}
      {mode === "source" ? (
        <div className="flex-1 overflow-auto bg-[var(--ui-bg)] p-4">
          <pre className="whitespace-pre-wrap font-mono text-sm text-[var(--ui-fg)]">
            {source}
          </pre>
        </div>
      ) : result.error ? (
        <div className="flex-1 overflow-auto bg-[var(--ui-bg)] p-4">
          <div className="flex items-start gap-2 rounded border border-red-500/30 bg-red-500/5 p-3">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
            <div>
              <p className="text-sm font-medium text-red-400">
                MDX Compilation Error
              </p>
              <pre className="mt-1 whitespace-pre-wrap font-mono text-xs text-red-300">
                {result.error}
              </pre>
            </div>
          </div>
        </div>
      ) : result.Component ? (
        <div className="relative flex-1 overflow-hidden">
          <div
            className="mdx-frame absolute inset-0 overflow-auto"
            style={{ background: "var(--content-bg)", color: "var(--content-fg)" }}
          >
            <div className="mx-auto max-w-3xl px-6 py-8">
              <div className="mdx-prose">
                <LinkPreviewProvider openInModal={setPreviewUrl}>
                  <result.Component />
                </LinkPreviewProvider>
              </div>
            </div>
          </div>
          {previewUrl && (
            <LinkPreviewModal
              url={previewUrl}
              onClose={() => setPreviewUrl(null)}
            />
          )}
        </div>
      ) : (
        <div
          className="flex flex-1 flex-col items-center justify-center gap-1.5 py-12 text-center"
          style={{ background: "var(--content-bg)", color: "var(--content-fg-muted)" }}
        >
          {source.trim() ? (
            <p className="text-sm">Compiling...</p>
          ) : (
            <>
              <Eye size={24} strokeWidth={1} className="opacity-30" />
              <p className="text-sm">Preview will appear here</p>
              <p className="text-xs opacity-60">
                Open and edit a file to see the rendered MDX output
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function ContentModeToggle({
  value,
  onChange,
}: {
  value: ThemeMode;
  onChange: (mode: ThemeMode) => void;
}) {
  const opts: Array<{ id: ThemeMode; label: string; Icon: typeof Sun }> = [
    { id: "light", label: "Light", Icon: Sun },
    { id: "dark", label: "Dark", Icon: Moon },
    { id: "system", label: "System", Icon: Monitor },
  ];
  return (
    <div className="ml-auto flex items-center gap-0.5 rounded border border-[var(--ui-border)] p-0.5">
      {opts.map(({ id, label, Icon }) => (
        <button
          key={id}
          onClick={() => onChange(id)}
          title={`Content: ${label}`}
          className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] transition-colors ${
            value === id
              ? "bg-[var(--ui-accent)]/10 text-[var(--ui-accent)]"
              : "text-[var(--ui-fg-muted)] hover:text-[var(--ui-fg)]"
          }`}
        >
          <Icon className="h-3 w-3" />
          <span className="hidden sm:inline">{label}</span>
        </button>
      ))}
    </div>
  );
}
