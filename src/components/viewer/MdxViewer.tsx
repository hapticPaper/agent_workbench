import { useState, useEffect } from "react";
import { compileMdx, type MdxCompileResult } from "../../lib/mdx";
import { Code, Eye, AlertTriangle } from "lucide-react";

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
      {/* Tab bar */}
      <div className="flex items-center gap-1 border-b border-[var(--color-border)] px-3 py-1">
        <button
          onClick={() => setMode("rendered")}
          className={`flex items-center gap-1 rounded px-2 py-1 text-xs ${
            mode === "rendered"
              ? "bg-[var(--color-accent)]/10 text-[var(--color-accent)]"
              : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
          }`}
        >
          <Eye className="h-3 w-3" /> Rendered
        </button>
        <button
          onClick={() => setMode("source")}
          className={`flex items-center gap-1 rounded px-2 py-1 text-xs ${
            mode === "source"
              ? "bg-[var(--color-accent)]/10 text-[var(--color-accent)]"
              : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
          }`}
        >
          <Code className="h-3 w-3" /> Source
        </button>
        {compiling && (
          <span className="ml-auto text-xs text-[var(--color-text-muted)]">
            Compiling...
          </span>
        )}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-auto p-4">
        {mode === "source" ? (
          <pre className="whitespace-pre-wrap font-mono text-sm text-[var(--color-text)]">
            {source}
          </pre>
        ) : result.error ? (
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
        ) : result.Component ? (
          <div className="prose prose-invert max-w-none text-sm text-[var(--color-text)]">
            <result.Component />
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center gap-1.5 py-12 text-center">
            {source.trim() ? (
              <p className="text-sm text-[var(--color-text-muted)]">Compiling...</p>
            ) : (
              <>
                <Eye size={24} strokeWidth={1} className="text-[var(--color-text-muted)] opacity-30" />
                <p className="text-sm text-[var(--color-text-muted)]">Preview will appear here</p>
                <p className="text-xs text-[var(--color-text-muted)] opacity-60">
                  Open and edit a file to see the rendered MDX output
                </p>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
