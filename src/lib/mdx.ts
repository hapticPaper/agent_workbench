/**
 * MDX compilation pipeline.
 *
 * Agent output is MDX. Compile it as-is. Model reasoning tags
 * (<think>, etc.) are registered as components so MDX handles them.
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

/** Strip <think>/<thinking>/etc. blocks before MDX compilation.
 *  These contain arbitrary markdown that breaks JSX parsing.
 *  The raw tab still shows the full output. */
function stripReasoningBlocks(source: string): string {
  let result = source.replace(
    /<(think|thinking|reasoning|reflect)>[\s\S]*?<\/\1>/gi,
    "",
  );
  // Strip unclosed reasoning block at end (still streaming)
  result = result.replace(/<(think|thinking|reasoning|reflect)>[\s\S]*$/gi, "");
  return result.trim();
}

export async function compileMdx(source: string): Promise<MdxCompileResult> {
  try {
    const cleaned = stripReasoningBlocks(source);
    if (!cleaned) {
      return { Component: null, error: null };
    }
    const result = await evaluate(cleaned, {
      ...(runtime as any),
      remarkPlugins: [remarkGfm],
      development: false,
    });
    const Raw = result.default as React.ComponentType<any>;
    const Wrapped: React.ComponentType = () => Raw({ components: allComponents });
    return { Component: Wrapped, error: null };
  } catch (err) {
    return {
      Component: null,
      error: err instanceof Error ? err.message : "MDX compilation failed",
    };
  }
}
