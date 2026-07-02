/**
 * MDX compilation pipeline.
 *
 * Model output is a mix of markdown and JSX components. We can't assume
 * the output is valid MDX — bare braces, unicode, wiki-links, etc. will
 * break acorn's JSX parser. Instead we:
 *
 * 1. Try full MDX evaluation (works when output is clean MDX).
 * 2. If that fails, split the output into JSX blocks and markdown
 *    segments, compile each JSX block individually, and render markdown
 *    segments with basic markdown→React conversion.
 *
 * This ensures components always render when they're valid JSX, even if
 * the surrounding prose contains things MDX can't parse.
 */

import { evaluate } from "@mdx-js/mdx";
import remarkGfm from "remark-gfm";
import * as runtime from "react/jsx-runtime";
import * as React from "react";
import { mdxComponents } from "../components/mdx";

export interface MdxCompileResult {
  Component: React.ComponentType | null;
  error: string | null;
}

function ReasoningBlock({ children }: { children?: React.ReactNode }) {
  return React.createElement(
    "details",
    { className: "mdx-reasoning" },
    React.createElement("summary", null, "Model reasoning"),
    children,
  );
}

const allComponents: Record<string, React.ComponentType<any>> = {
  ...mdxComponents,
  think: ReasoningBlock,
  thinking: ReasoningBlock,
  reasoning: ReasoningBlock,
  reflect: ReasoningBlock,
  output: ({ children }: { children?: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
};

// ── Preprocessing ────────────────────────────────────────────────────

function stripReasoningBlocks(source: string): string {
  let result = source.replace(
    /<(think|thinking|reasoning|reflect)>[\s\S]*?<\/\1>/gi,
    "",
  );
  result = result.replace(/<(think|thinking|reasoning|reflect)>[\s\S]*$/gi, "");
  return result.trim();
}

/**
 * Unwrap ```mdx fences that DON'T contain JSX components — these are
 * just markdown the model wrapped in a fence for clarity. Fences that
 * contain JSX components are left intact so `splitIntoSegments` can
 * extract them as JSX blocks (see `extractMdxFencedSegments`).
 */
function unwrapMdxCodeFences(source: string): string {
  return source.replace(/```mdx\s*\n([\s\S]*?)```/gi, (_match, inner: string) => {
    // If the fenced block contains JSX components, keep it fenced —
    // splitIntoSegments will handle it
    if (/<[A-Z]/.test(inner)) return _match;
    // Plain markdown inside ```mdx — just unwrap
    return inner;
  });
}

function stripHtmlComments(source: string): string {
  return source.replace(/<!--[\s\S]*?-->/g, "");
}

/**
 * Strip bare HTML wrapper tags (<div>, <span>, <section>, etc.) that models
 * sometimes emit around MDX content. These break the MDX parser when they
 * appear as orphaned tags or when they wrap JSX components inside what the
 * segment splitter treats as markdown.
 *
 * We only strip tags that are NOT self-closing and have no props (or only
 * className), so we don't accidentally remove meaningful component markup.
 */
function stripHtmlWrapperTags(source: string): string {
  // Remove opening and closing tags for common HTML wrapper elements
  // that have no props or only className/style
  return source.replace(
    /^\s*<\/?(div|span|section|article|main|header|footer)(\s+(?:className|class|style)="[^"]*")?\s*>\s*$/gm,
    "",
  );
}

/**
 * Fix multiline string literals in JSX props. Models sometimes produce:
 *   children: "line1
 *              line2"
 * which is invalid JS (bare newlines in double-quoted strings). We replace
 * the newlines with `\n` escape sequences so acorn can parse them.
 *
 * Only operates on self-closing tags (`<Tag ... />`) because paired tags
 * contain free-form markdown children where apostrophes and quotes are
 * regular punctuation, not string delimiters.
 */
function fixMultilineStringsInJsx(source: string): string {
  // Only match self-closing tags whose body contains no further `<`,
  // so we don't accidentally span across intervening paired-tag content.
  return source.replace(
    /(<[A-Z][A-Za-z]*(?:[^<])*?\/>)/g,
    (jsxBlock) => {
      const chars = [...jsxBlock];
      const result: string[] = [];
      let inString: string | null = null;

      for (let i = 0; i < chars.length; i++) {
        const ch = chars[i];

        if (inString) {
          if (ch === "\\") {
            result.push(ch);
            i++;
            if (i < chars.length) result.push(chars[i]);
            continue;
          }
          if (ch === inString) {
            inString = null;
            result.push(ch);
            continue;
          }
          if (ch === "\n") {
            result.push("\\n");
            continue;
          }
          result.push(ch);
        } else {
          if (ch === '"' || ch === "'") {
            inString = ch;
          }
          result.push(ch);
        }
      }
      return result.join("");
    },
  );
}

/**
 * Escape bare `&` inside JSX string props across multi-line component blocks.
 * Only operates within JSX segments (between `<Component` and `/>` or `</Component>`),
 * so markdown prose is untouched.
 */
function escapeAmpersandsInJsx(source: string): string {
  // Only match self-closing tags whose body contains no further `<`,
  // so we don't accidentally span across intervening paired-tag content.
  return source.replace(
    /(<[A-Z][A-Za-z]*(?:[^<])*?\/>)/g,
    (jsxBlock) => {
      // Within the JSX block, fix & inside quoted strings
      return jsxBlock.replace(
        /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g,
        (quoted) => {
          const quote = quoted[0];
          const inner = quoted.slice(1, -1);
          const fixed = inner.replace(/&(?!(?:#\d+|#x[\da-fA-F]+|[a-zA-Z]\w*);)/g, "&amp;");
          if (fixed === inner) return quoted;
          return quote + fixed + quote;
        },
      );
    },
  );
}

/**
 * Fix common agent mistakes in JSX prop expressions:
 *
 * 1. Badge presets placed outside strings:
 *    "NEWS_SOURCES" #optional  →  "NEWS_SOURCES #optional"
 *
 * 2. Bare #badge after non-string values (e.g. true #optional):
 *    true #optional  →  "true #optional"
 */
const KNOWN_BADGES = "active|inactive|required|optional|warning|new|deprecated";

function fixBadgeSyntax(source: string): string {
  // Pattern 1: "value" #badge  →  "value #badge"
  const outsideString = new RegExp(
    `"([^"]*)"\\s+(#(?:${KNOWN_BADGES}))`,
    "g",
  );
  let result = source.replace(outsideString, '"$1 $2"');

  // Pattern 2: bare_value #badge  →  "bare_value #badge",
  // Matches things like:  true #optional  or  123 #active
  // Also handles stray comma before badge: true, #optional → "true #optional",
  const bareValue = new RegExp(
    `(:\\s*)(\\w+)(,?)\\s+(#(?:${KNOWN_BADGES}))(\\s*[,}\\n])`,
    "g",
  );
  result = result.replace(bareValue, '$1"$2 $4"$3$5');

  // Pattern 3: ["val"] #badge  →  "val #badge"  (single-element arrays)
  const arrayBadge = new RegExp(
    `\\["([^"]*)"\\]\\s+(#(?:${KNOWN_BADGES}))`,
    "g",
  );
  result = result.replace(arrayBadge, '"$1 $2"');

  // Pattern 4: [...multiple...] #badge  →  "item1, item2 #badge"  (multi-element arrays)
  const multiArrayBadge = new RegExp(
    `\\[([^\\]]+)\\]\\s+(#(?:${KNOWN_BADGES}))`,
    "g",
  );
  result = result.replace(multiArrayBadge, (_m, inner: string, badge: string) => {
    const items = inner.split(",").map((s) => s.trim().replace(/^"|"$/g, ""));
    return `"${items.join(", ")} ${badge}"`;
  });

  // Catch-all: strip any remaining orphaned #badge tokens that would break JS parsing.
  // This runs last so we don't lose badges we could have saved above.
  const orphanBadge = new RegExp(
    `\\s+#(?:${KNOWN_BADGES})(?=\\s*[,}\\]\\n])`,
    "g",
  );
  result = result.replace(orphanBadge, "");

  return result;
}

/**
 * Extract `edges` arrays that agents mistakenly nest inside node objects
 * and hoist them into a standalone variable that can be referenced.
 *
 * This works on the raw text level: within a nodes={[...]} prop, find
 * edges: [...] blocks, remove them, and collect them. If the component
 * doesn't already have a top-level edges prop, inject one.
 */
function hoistNestedEdges(source: string): string {
  // Only process AgentDiagram blocks
  return source.replace(
    /(<AgentDiagram\b)([\s\S]*?)(\/\s*>)/g,
    (_match, open: string, body: string, close: string) => {
      const collectedEdges: string[] = [];

      // Remove edges: [...] from inside node objects and collect them
      const cleaned = body.replace(
        /,?\s*edges:\s*\[([^\]]*)\]/g,
        (_m, edgeContent: string) => {
          // Parse individual edge objects from the array content
          const edgeObjects = edgeContent.match(/\{[^}]+\}/g);
          if (edgeObjects) {
            collectedEdges.push(...edgeObjects);
          }
          return "";
        },
      );

      // If we found nested edges and there's no top-level edges prop, inject one
      if (collectedEdges.length > 0 && !/edges\s*=\s*\{/.test(cleaned)) {
        const edgesProp = `\nedges={[\n${collectedEdges.map((e) => "  " + e.trim()).join(",\n")},\n]}`;
        return open + cleaned + edgesProp + "\n" + close;
      }

      return open + cleaned + close;
    },
  );
}

// ── Segment-based compilation ────────────────────────────────────────

interface Segment {
  type: "markdown" | "jsx";
  content: string;
}

/**
 * Pre-split: extract ```mdx fenced blocks that contain JSX components.
 * Returns alternating segments — markdown (outside fences) and jsx (inside).
 * The jsx segments have fences stripped so they're ready for compilation.
 */
function extractMdxFencedSegments(source: string): Segment[] {
  const fenceRe = /```mdx\s*\n([\s\S]*?)```/gi;
  const segments: Segment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = fenceRe.exec(source)) !== null) {
    const inner = match[1];
    if (!/<[A-Z]/.test(inner)) continue;

    if (match.index > lastIndex) {
      segments.push({ type: "markdown", content: source.slice(lastIndex, match.index) });
    }
    segments.push({ type: "jsx", content: inner.trim() });
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < source.length) {
    segments.push({ type: "markdown", content: source.slice(lastIndex) });
  }

  return segments.length > 0 ? segments : [{ type: "markdown", content: source }];
}

/**
 * Split source into alternating markdown and JSX segments.
 * JSX segments are complete component blocks — either:
 *   - <Component ...>children</Component>
 *   - <Component ... /> (self-closing, possibly multi-line)
 *
 * Also respects ```mdx fences: content inside a fence with JSX
 * components is treated as a single JSX segment.
 */
function splitIntoSegments(source: string): Segment[] {
  const preSplit = extractMdxFencedSegments(source);

  if (preSplit.length > 1 || (preSplit.length === 1 && preSplit[0].type === "jsx")) {
    const result: Segment[] = [];
    for (const seg of preSplit) {
      if (seg.type === "jsx") {
        result.push(...splitLines(seg.content));
      } else {
        const trimmed = seg.content.trim();
        if (trimmed) {
          result.push(...splitLines(trimmed));
        }
      }
    }
    return result;
  }

  return splitLines(source);
}

/** Line-level segment splitting (the original algorithm). */
function splitLines(source: string): Segment[] {
  const segments: Segment[] = [];
  const lines = source.split("\n");
  let current: string[] = [];
  let inJsx = false;
  let jsxTag = "";
  /** true when the opening line has `>` (paired tag with children),
   *  false when props span multiple lines (self-closing). */
  let pairedTag = false;

  const flushMarkdown = () => {
    if (current.length > 0) {
      segments.push({ type: "markdown", content: current.join("\n") });
      current = [];
    }
  };

  const flushJsx = () => {
    if (current.length > 0) {
      segments.push({ type: "jsx", content: current.join("\n") });
      current = [];
    }
    inJsx = false;
    jsxTag = "";
    pairedTag = false;
  };

  for (const line of lines) {
    const trimmed = line.trim();

    if (!inJsx) {
      // Check for JSX component start
      const tagMatch = trimmed.match(/^<([A-Z][A-Za-z]*)/);
      if (tagMatch) {
        flushMarkdown();
        inJsx = true;
        jsxTag = tagMatch[1];
        current.push(trimmed); // dedent

        // Single-line self-closing: <Component ... />
        if (trimmed.endsWith("/>")) {
          flushJsx();
          continue;
        }
        // Single-line with closing tag: <Component ...>...</Component>
        if (new RegExp(`</${jsxTag}>`).test(trimmed)) {
          flushJsx();
          continue;
        }

        // Determine if this is a paired tag (opening tag closed with ">")
        // e.g. <MetricGrid columns={3}>  →  paired, wait for </MetricGrid>
        // vs.  <AgentChart              →  multiline self-closing, wait for />
        const openTagClosed = new RegExp(`^<${jsxTag}(\\s[^>]*)?>\\s*$`).test(trimmed)
          || new RegExp(`^<${jsxTag}>$`).test(trimmed)
          || (trimmed.endsWith(">") && !trimmed.endsWith("/>"));
        pairedTag = openTagClosed;

        continue;
      }

      // Regular markdown line
      current.push(line);
    } else {
      // Inside a JSX block — collect until it closes

      if (pairedTag) {
        current.push(trimmed); // dedent
        // Paired tag: ONLY close on the matching </Tag>
        if (new RegExp(`</${jsxTag}>\\s*$`).test(trimmed)) {
          flushJsx();
          continue;
        }
      } else {
        // Multi-line self-closing component

        // If we hit a blank line, a new component, or markdown, the model
        // forgot to close the tag — implicitly close it with />
        const looksLikeNewBlock = !trimmed
          || /^<[A-Z]/.test(trimmed)
          || /^#{1,6}\s/.test(trimmed)
          || /^[-*]\s/.test(trimmed);

        if (looksLikeNewBlock && current.length > 1) {
          // Auto-close: append /> to make it valid JSX
          const last = current[current.length - 1];
          if (!last.endsWith("/>") && !last.endsWith(">")) {
            current[current.length - 1] = last + " />";
          } else if (!last.endsWith("/>")) {
            current.push("/>");
          }
          flushJsx();
          // Re-process this line as a new segment
          if (trimmed) {
            const tagMatch2 = trimmed.match(/^<([A-Z][A-Za-z]*)/);
            if (tagMatch2) {
              inJsx = true;
              jsxTag = tagMatch2[1];
              current.push(trimmed);
              if (trimmed.endsWith("/>")) { flushJsx(); }
              else if (new RegExp(`</${jsxTag}>`).test(trimmed)) { flushJsx(); }
              else { pairedTag = trimmed.endsWith(">") && !trimmed.endsWith("/>"); }
            } else {
              current.push(line);
            }
          }
          continue;
        }

        current.push(trimmed); // dedent

        // Line ends with />
        if (trimmed.endsWith("/>")) {
          flushJsx();
          continue;
        }
        // Model closed it as a paired tag instead
        if (new RegExp(`</${jsxTag}>\\s*$`).test(trimmed)) {
          flushJsx();
          continue;
        }
      }
    }
  }

  // Flush remaining content
  if (inJsx) {
    // Unclosed JSX — treat as markdown to avoid losing content
    segments.push({ type: "markdown", content: current.join("\n") });
  } else {
    flushMarkdown();
  }

  return segments;
}

/** Evaluate an MDX string. Throws on failure. */
async function evaluateMdx(source: string): Promise<React.ComponentType> {
  const result = await evaluate(source, {
    ...(runtime as any),
    remarkPlugins: [remarkGfm],
    development: false,
  });
  const Raw = result.default as React.ComponentType<any>;
  return () => React.createElement(Raw, { components: allComponents });
}

/**
 * MDX requires blank lines between a paired JSX tag and its markdown
 * children — otherwise the content is parsed as a paragraph and the
 * closing tag errors with "Expected closing tag after end of paragraph".
 * This pads:
 *     <Tag>
 *     **bold content**
 *     </Tag>
 * into:
 *     <Tag>
 *
 *     **bold content**
 *
 *     </Tag>
 */
function padPairedJsxChildren(jsx: string): string {
  const lines = jsx.split("\n");
  if (lines.length < 3) return jsx;

  const first = lines[0].trim();
  const last = lines[lines.length - 1].trim();
  const openMatch = first.match(/^<([A-Z][A-Za-z]*)(?:\s|>)/);
  const closeMatch = last.match(/^<\/([A-Z][A-Za-z]*)>\s*$/);
  if (!openMatch || !closeMatch || openMatch[1] !== closeMatch[1]) return jsx;
  if (!first.endsWith(">") || first.endsWith("/>")) return jsx;

  const inner = lines.slice(1, -1);
  const alreadyPadded = inner.length > 0 && inner[0].trim() === "" && inner[inner.length - 1].trim() === "";
  if (alreadyPadded) return jsx;

  return [lines[0], "", ...inner, "", lines[lines.length - 1]].join("\n");
}

/** Compile a single JSX segment into a React component. */
async function compileJsxSegment(jsx: string): Promise<React.ComponentType> {
  try {
    return await evaluateMdx(jsx);
  } catch {
    // Retry with blank lines around children (MDX needs them for markdown)
    return evaluateMdx(padPairedJsxChildren(jsx));
  }
}

/**
 * Compile a markdown segment. Escapes braces so MDX doesn't
 * try to parse them as JSX expressions.
 */
async function compileMarkdownSegment(md: string): Promise<React.ComponentType> {
  let escaped = md.replace(/[{}]/g, (ch) => "\\" + ch);
  escaped = escaped.replace(/<!--[\s\S]*?-->/g, "");
  // Strip orphaned HTML tags that models leave in markdown (e.g. </div>)
  escaped = escaped.replace(/^\s*<\/?(div|span|section|article|main|header|footer)\s*>\s*$/gm, "");
  return evaluateMdx(escaped);
}

/**
 * Segment-based compilation: split into markdown and JSX blocks,
 * compile each independently, compose into a single component.
 */
async function compileSegmented(source: string): Promise<MdxCompileResult> {
  const segments = splitIntoSegments(source);
  const compiled: React.ComponentType[] = [];

  for (const seg of segments) {
    try {
      if (seg.type === "jsx") {
        compiled.push(await compileJsxSegment(seg.content));
      } else {
        const trimmed = seg.content.trim();
        if (!trimmed) continue;
        compiled.push(await compileMarkdownSegment(trimmed));
      }
    } catch {
      // If a segment fails, render it as a pre block so content isn't lost
      const text = seg.content;
      compiled.push(() =>
        React.createElement("pre", {
          className: "whitespace-pre-wrap font-mono text-xs opacity-60",
          children: text,
        }),
      );
    }
  }

  if (compiled.length === 0) {
    return { Component: null, error: null };
  }

  const Composed: React.ComponentType = () =>
    React.createElement(React.Fragment, null, ...compiled.map((C, i) =>
      React.createElement(C, { key: i }),
    ));

  return { Component: Composed, error: null };
}

// ── Main entry point ─────────────────────────────────────────────────

export async function compileMdx(source: string): Promise<MdxCompileResult> {
  let cleaned = stripReasoningBlocks(source);
  if (!cleaned) {
    return { Component: null, error: null };
  }
  cleaned = unwrapMdxCodeFences(cleaned);
  cleaned = stripHtmlComments(cleaned);
  cleaned = stripHtmlWrapperTags(cleaned);
  cleaned = fixMultilineStringsInJsx(cleaned);
  cleaned = escapeAmpersandsInJsx(cleaned);
  cleaned = fixBadgeSyntax(cleaned);
  cleaned = hoistNestedEdges(cleaned);

  // If the source contains ```mdx fences with JSX components, skip the
  // full-MDX attempt — MDX would render them as code blocks instead of
  // compiling the components. Go straight to segmented compilation which
  // knows how to extract and compile fenced JSX.
  const hasFencedJsx = /```mdx\s*\n[\s\S]*?<[A-Z][\s\S]*?```/i.test(cleaned);

  // 1. Try full MDX evaluation — works when the entire output is valid MDX
  if (!hasFencedJsx) {
    try {
      const Component = await evaluateMdx(cleaned);
      return { Component, error: null };
    } catch {
      // Full evaluation failed — fall through to segmented approach
    }
  }

  // 2. Split into JSX blocks and markdown, compile each independently
  try {
    return await compileSegmented(cleaned);
  } catch (err) {
    return {
      Component: null,
      error: err instanceof Error ? err.message : "MDX compilation failed",
    };
  }
}

/** @internal — exported for tests only */
export const _internal = {
  splitIntoSegments,
  splitLines,
  extractMdxFencedSegments,
  stripHtmlWrapperTags,
  stripReasoningBlocks,
  unwrapMdxCodeFences,
  fixMultilineStringsInJsx,
  escapeAmpersandsInJsx,
  fixBadgeSyntax,
  hoistNestedEdges,
  padPairedJsxChildren,
};
