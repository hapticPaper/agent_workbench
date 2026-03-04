/**
 * CodeBlock — Shiki-powered syntax highlighting for MDX.
 *
 * Agents produce:
 *   <CodeBlock language="typescript" title="example.ts">
 *     const x = 42;
 *   </CodeBlock>
 *
 * Also wired as the default `pre` / `code` override so fenced code blocks
 * (```ts ... ```) automatically get syntax highlighting.
 */

import { useState, useEffect, useRef } from "react";
import { codeToHtml } from "shiki";
import DOMPurify from "dompurify";
import { Copy, Check } from "lucide-react";

interface CodeBlockProps {
  /** Programming language (e.g. "typescript", "python", "json") */
  language?: string;
  /** Optional title bar label */
  title?: string;
  /** Code content — can be passed as children or as a `code` prop */
  children?: React.ReactNode;
  code?: string;
  /** Show line numbers */
  lineNumbers?: boolean;
}

function extractText(children: React.ReactNode): string {
  if (typeof children === "string") return children;
  if (Array.isArray(children)) return children.map(extractText).join("");
  if (children && typeof children === "object" && "props" in children) {
    return extractText((children as any).props.children);
  }
  return String(children ?? "");
}

export function CodeBlock({
  language = "text",
  title,
  children,
  code,
  lineNumbers = false,
}: CodeBlockProps) {
  const raw = (code ?? extractText(children)).replace(/\n$/, "");
  const [html, setHtml] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    let cancelled = false;
    codeToHtml(raw, {
      lang: language,
      theme: "github-dark-default",
    })
      .then((result) => {
        if (!cancelled) setHtml(DOMPurify.sanitize(result));
      })
      .catch(() => {
        // Fallback: unsupported language
        if (!cancelled) setHtml(null);
      });
    return () => {
      cancelled = true;
    };
  }, [raw, language]);

  const handleCopy = () => {
    navigator.clipboard.writeText(raw);
    setCopied(true);
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="group my-3 overflow-hidden rounded-lg border border-[var(--color-border)] bg-[#0d1117]">
      {/* Header bar */}
      {(title || language !== "text") && (
        <div className="flex items-center justify-between border-b border-[var(--color-border)] px-3 py-1.5">
          <span className="text-[11px] font-medium text-[var(--color-text-muted)]">
            {title ?? language}
          </span>
          <button
            onClick={handleCopy}
            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[var(--color-text-muted)] opacity-0 transition-opacity hover:text-[var(--color-text-primary)] group-hover:opacity-100"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-[var(--color-success)]" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                Copy
              </>
            )}
          </button>
        </div>
      )}

      {/* Code content */}
      {html ? (
        <div
          className={`overflow-x-auto p-4 text-sm leading-relaxed [&_pre]:!bg-transparent [&_pre]:!m-0 [&_pre]:!p-0 ${
            lineNumbers ? "[&_.line]:before:mr-4 [&_.line]:before:inline-block [&_.line]:before:w-4 [&_.line]:before:text-right [&_.line]:before:text-[var(--color-text-muted)] [&_.line]:before:content-[counter(line-number)] [&_pre]:counter-reset-[line-number] [&_.line]:counter-increment-[line-number]" : ""
          }`}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <pre className="overflow-x-auto p-4 text-sm leading-relaxed text-[var(--color-text-primary)]">
          <code>{raw}</code>
        </pre>
      )}
    </div>
  );
}

/**
 * MDX override for fenced code blocks.
 * Maps ```lang ... ``` → <CodeBlock language="lang">
 */
export function MdxPre({ children, ...props }: any) {
  // MDX compiles ```lang to <pre><code className="language-lang">
  if (
    children?.props?.className &&
    typeof children.props.children === "string"
  ) {
    const lang = children.props.className.replace("language-", "");
    return <CodeBlock language={lang}>{children.props.children}</CodeBlock>;
  }
  return <pre {...props}>{children}</pre>;
}
