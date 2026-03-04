import { useState, useMemo } from "react";
import { GALLERY_EXAMPLES, type GalleryExample } from "../../shared/componentRef";
import { compileMdx, type MdxCompileResult } from "../lib/mdx";
import { Code, Eye, Layers, Copy, Check } from "lucide-react";
import { useEffect, useRef } from "react";

type Category = GalleryExample["category"] | "all";

const CATEGORY_LABELS: Record<Category, string> = {
  all: "All",
  chart: "Charts",
  table: "Tables",
  code: "Code",
  diagram: "Diagrams",
  callout: "Callouts",
  metric: "Metrics",
  composite: "Composite",
};

export function GalleryPage() {
  const [activeCategory, setActiveCategory] = useState<Category>("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const filtered = useMemo(
    () =>
      activeCategory === "all"
        ? GALLERY_EXAMPLES
        : GALLERY_EXAMPLES.filter((ex) => ex.category === activeCategory),
    [activeCategory],
  );

  return (
    <div className="absolute inset-0 overflow-auto">
      <div className="mx-auto max-w-5xl p-6">
        {/* Header */}
        <div className="mb-6">
          <div className="flex items-center gap-2">
            <Layers className="h-5 w-5 text-[var(--color-accent)]" />
            <h1 className="text-lg font-semibold text-[var(--color-text-primary)]">
              Component Gallery
            </h1>
          </div>
          <p className="mt-1 text-xs text-[var(--color-text-muted)]">
            Live examples of every MDX component agents can produce. Click any
            example to see its source.
          </p>
        </div>

        {/* Category filter */}
        <div className="mb-6 flex flex-wrap gap-1.5">
          {(Object.keys(CATEGORY_LABELS) as Category[]).map((cat) => (
            <button
              key={cat}
              onClick={() => setActiveCategory(cat)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                activeCategory === cat
                  ? "bg-[var(--color-accent)] text-white"
                  : "bg-[var(--color-bg-secondary)] text-[var(--color-text-muted)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text-secondary)]"
              }`}
            >
              {CATEGORY_LABELS[cat]}
            </button>
          ))}
        </div>

        {/* Examples grid */}
        <div className="flex flex-col gap-6">
          {filtered.map((example) => (
            <GalleryCard
              key={example.id}
              example={example}
              expanded={expandedId === example.id}
              onToggleSource={() =>
                setExpandedId(expandedId === example.id ? null : example.id)
              }
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function GalleryCard({
  example,
  expanded,
  onToggleSource,
}: {
  example: GalleryExample;
  expanded: boolean;
  onToggleSource: () => void;
}) {
  const [result, setResult] = useState<MdxCompileResult>({
    Component: null,
    error: null,
  });
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    compileMdx(example.source).then(setResult);
  }, [example.source]);

  const handleCopy = () => {
    navigator.clipboard.writeText(example.source);
    setCopied(true);
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="overflow-hidden rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-secondary)]">
      {/* Card header */}
      <div className="flex items-center justify-between border-b border-[var(--color-border)] px-4 py-2.5">
        <div>
          <h3 className="text-sm font-medium text-[var(--color-text-primary)]">
            {example.title}
          </h3>
          <p className="text-[11px] text-[var(--color-text-muted)]">
            {example.description}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="rounded-full bg-[var(--color-bg-hover)] px-2 py-0.5 text-[10px] font-medium text-[var(--color-text-muted)]">
            {example.category}
          </span>
          <button
            onClick={handleCopy}
            className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-[var(--color-text-muted)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text-secondary)]"
            title="Copy MDX source"
          >
            {copied ? (
              <Check className="h-3 w-3 text-[var(--color-success)]" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
          </button>
          <button
            onClick={onToggleSource}
            className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] transition-colors ${
              expanded
                ? "bg-[var(--color-accent)]/10 text-[var(--color-accent)]"
                : "text-[var(--color-text-muted)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text-secondary)]"
            }`}
          >
            {expanded ? (
              <>
                <Eye className="h-3 w-3" /> Preview
              </>
            ) : (
              <>
                <Code className="h-3 w-3" /> Source
              </>
            )}
          </button>
        </div>
      </div>

      {/* Rendered preview or source */}
      <div className="p-4">
        {expanded ? (
          <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg bg-[#0d1117] p-4 font-mono text-xs leading-relaxed text-[var(--color-text-primary)]">
            {example.source}
          </pre>
        ) : result.error ? (
          <div className="rounded bg-[var(--color-error)]/10 p-3 text-sm text-[var(--color-error)]">
            {result.error}
          </div>
        ) : result.Component ? (
          <div className="prose prose-invert max-w-none text-sm text-[var(--color-text-primary)]">
            <result.Component />
          </div>
        ) : (
          <div className="flex items-center justify-center py-8">
            <p className="text-xs text-[var(--color-text-muted)]">
              Compiling...
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
