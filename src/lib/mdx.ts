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

function unwrapMdxCodeFences(source: string): string {
  let result = source;
  result = result.replace(/```mdx\s*\n([\s\S]*?)```/gi, "$1");

  const firstComponentIdx = result.search(/<[A-Z]/);
  const firstHeadingIdx = result.search(/^#\s/m);
  const firstMdxElement = Math.min(
    firstComponentIdx >= 0 ? firstComponentIdx : Infinity,
    firstHeadingIdx >= 0 ? firstHeadingIdx : Infinity,
  );
  if (firstMdxElement > 0 && firstMdxElement < Infinity) {
    const preamble = result.slice(0, firstMdxElement);
    if (!/<[A-Z]/.test(preamble) && preamble.split("\n").length <= 5) {
      result = result.slice(firstMdxElement);
    }
  }
  return result;
}

function stripHtmlComments(source: string): string {
  return source.replace(/<!--[\s\S]*?-->/g, "");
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
 * Split source into alternating markdown and JSX segments.
 * JSX segments are complete component blocks — either:
 *   - <Component ...>children</Component>
 *   - <Component ... /> (self-closing, possibly multi-line)
 */
function splitIntoSegments(source: string): Segment[] {
  const segments: Segment[] = [];
  const lines = source.split("\n");
  let current: string[] = [];
  let inJsx = false;
  let jsxTag = "";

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
        // Opening tag with > but no close yet — paired tag, children follow
        // Or multi-line self-closing — props continue on next lines
        continue;
      }

      // Regular markdown line
      current.push(line);
    } else {
      // Inside a JSX block — collect until it closes
      current.push(trimmed); // dedent

      // Self-closing end: standalone />
      if (/^\/>$/.test(trimmed)) {
        flushJsx();
        continue;
      }
      // Closing tag: </Component>
      if (new RegExp(`^</${jsxTag}>`).test(trimmed)) {
        flushJsx();
        continue;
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
  return () => Raw({ components: allComponents });
}

/** Compile a single JSX segment into a React component. */
async function compileJsxSegment(jsx: string): Promise<React.ComponentType> {
  // JSX blocks are valid MDX on their own — evaluate directly
  return evaluateMdx(jsx);
}

/**
 * Compile a markdown segment. Escapes braces so MDX doesn't
 * try to parse them as JSX expressions.
 */
async function compileMarkdownSegment(md: string): Promise<React.ComponentType> {
  let escaped = md.replace(/[{}]/g, (ch) => "\\" + ch);
  escaped = escaped.replace(/<!--[\s\S]*?-->/g, "");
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
  cleaned = fixBadgeSyntax(cleaned);
  cleaned = hoistNestedEdges(cleaned);

  // 1. Try full MDX evaluation — works when the entire output is valid MDX
  try {
    const Component = await evaluateMdx(cleaned);
    return { Component, error: null };
  } catch {
    // Full evaluation failed — fall through to segmented approach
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
