/**
 * CodeBlock — Shiki-powered syntax highlighting for MDX, fed by the
 * active VSCode theme via ThemeProvider.
 *
 * Two roles:
 *   1. Explicit `<CodeBlock language="ts" title="...">` from agents.
 *   2. Default override for MDX-compiled fenced ```lang blocks (see
 *      `MdxPre` — registered in components/mdx/index.ts).
 *
 * Chrome (border, header bar) uses --content-* tokens so the block
 * sits in the rendered content without dragging in chrome theme.
 * The code panel itself is painted by Shiki's theme — its background
 * and foreground come from the user's chosen VSCode theme. The HTML
 * returned by useShikiHtml is already DOMPurify-sanitized.
 */

import { useState, useRef } from "react";
import { Copy, Check } from "lucide-react";
import { useShikiHtml } from "../../lib/theme/useShikiHtml";

interface CodeBlockProps {
  language?: string;
  title?: string;
  children?: React.ReactNode;
  code?: string;
  lineNumbers?: boolean;
}

function extractText(children: React.ReactNode): string {
  if (typeof children === "string") return children;
  if (Array.isArray(children)) return children.map(extractText).join("");
  if (children && typeof children === "object" && "props" in children) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return extractText((children as any).props.children);
  }
  return String(children ?? "");
}

export function CodeBlock({
  language = "text",
  title,
  children,
  code,
}: CodeBlockProps) {
  const raw = (code ?? extractText(children)).replace(/\n$/, "");
  const { html } = useShikiHtml(raw, language);
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const handleCopy = () => {
    navigator.clipboard.writeText(raw);
    setCopied(true);
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopied(false), 2000);
  };

  const showHeader = Boolean(title) || (language && language !== "text");

  return (
    <div
      className="group my-3 overflow-hidden rounded-lg border"
      style={{ borderColor: "var(--content-code-block-border)" }}
    >
      {showHeader && (
        <div
          className="flex items-center justify-between px-3 py-1.5 text-[11px]"
          style={{
            borderBottom: "1px solid var(--content-code-block-border)",
            background: "var(--content-code-block-bg)",
            color: "var(--content-fg-muted)",
          }}
        >
          <span className="font-medium">{title ?? language}</span>
          <button
            onClick={handleCopy}
            className="flex items-center gap-1 rounded px-1.5 py-0.5 opacity-0 transition-opacity group-hover:opacity-100"
            style={{ color: "var(--content-fg-muted)" }}
          >
            {copied ? (
              <>
                <Check className="h-3 w-3" />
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

      {html ? (
        <div
          className="overflow-x-auto text-sm leading-relaxed [&_pre]:!m-0 [&_pre]:!p-4"
          // Pre-sanitized by useShikiHtml via DOMPurify before being returned.
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <pre
          className="overflow-x-auto p-4 text-sm leading-relaxed"
          style={{
            background: "var(--content-code-block-bg)",
            color: "var(--content-code-inline-fg)",
          }}
        >
          <code>{raw}</code>
        </pre>
      )}
    </div>
  );
}

/**
 * MDX override for fenced code blocks.
 * Maps ```lang ... ``` → <CodeBlock language="lang">.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function MdxPre({ children, ...props }: any) {
  if (
    children?.props?.className &&
    typeof children.props.children === "string"
  ) {
    const lang = children.props.className.replace("language-", "");
    return <CodeBlock language={lang}>{children.props.children}</CodeBlock>;
  }
  return <pre {...props}>{children}</pre>;
}
