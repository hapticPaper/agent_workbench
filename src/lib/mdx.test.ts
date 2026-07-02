import { describe, it, expect } from "vitest";
import { _internal, compileMdx } from "./mdx";

const {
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
} = _internal;

// ── splitIntoSegments ───────────────────────────────────────────────

describe("splitIntoSegments", () => {
  it("separates markdown from JSX components", () => {
    const result = splitIntoSegments("### Title\n\nSome text\n\n<Callout>\nHello\n</Callout>\n\nMore text");
    expect(result).toEqual([
      { type: "markdown", content: "### Title\n\nSome text\n" },
      { type: "jsx", content: "<Callout>\nHello\n</Callout>" },
      { type: "markdown", content: "\nMore text" },
    ]);
  });

  it("handles single-line self-closing components", () => {
    const result = splitIntoSegments('<MetricCard label="A" value="1" />');
    expect(result).toEqual([
      { type: "jsx", content: '<MetricCard label="A" value="1" />' },
    ]);
  });

  it("handles multi-line self-closing components", () => {
    const result = splitIntoSegments(
      '<AgentChart\ntype="bar"\ntitle="Test"\ndata={[\n{ name: "A", value: 10 }\n]}\n/>'
    );
    expect(result).toEqual([
      {
        type: "jsx",
        content: '<AgentChart\ntype="bar"\ntitle="Test"\ndata={[\n{ name: "A", value: 10 }\n]}\n/>',
      },
    ]);
  });

  it("does NOT break parent on nested self-closing children", () => {
    const source = [
      "<MetricGrid columns={3}>",
      '<MetricCard label="A" value="1" />',
      '<MetricCard label="B" value="2" />',
      "</MetricGrid>",
    ].join("\n");

    const result = splitIntoSegments(source);
    expect(result).toEqual([
      { type: "jsx", content: source },
    ]);
  });

  it("auto-closes self-closing component when model forgets />", () => {
    const source = [
      "<AgentChart",
      'type="pie"',
      'title="Test"',
      "data={[",
      '{ name: "A", value: 75 }',
      "]}",
      "",
      '<Callout type="info">',
      "Some text.",
      "</Callout>",
    ].join("\n");

    const result = splitIntoSegments(source);
    expect(result.length).toBeGreaterThanOrEqual(2);
    expect(result[0].type).toBe("jsx");
    expect(result[0].content).toContain("<AgentChart");
    expect(result[0].content).toMatch(/\/>\s*$/); // auto-closed
    const calloutSeg = result.find((s) => s.content.includes("<Callout"));
    expect(calloutSeg).toBeDefined();
    expect(calloutSeg!.type).toBe("jsx");
  });

  it("auto-closes when a markdown heading follows unclosed component", () => {
    const source = "<AgentChart\ntype=\"bar\"\ndata={[]}\n\n### Next Section";
    const result = splitIntoSegments(source);
    expect(result[0].type).toBe("jsx");
    expect(result[0].content).toMatch(/\/>\s*$/);
    expect(result.some((s) => s.type === "markdown" && s.content.includes("### Next Section"))).toBe(true);
  });

  it("handles single-line paired tag", () => {
    const result = splitIntoSegments("<Callout>Important!</Callout>");
    expect(result).toEqual([
      { type: "jsx", content: "<Callout>Important!</Callout>" },
    ]);
  });

  it("treats unclosed JSX as markdown to preserve content", () => {
    const result = splitIntoSegments("<AgentChart\ntype=\"bar\"");
    // No blank line or new block to trigger auto-close, so it stays unclosed
    // The flush at end treats it as markdown
    expect(result).toHaveLength(1);
    expect(result[0].type).toBe("markdown");
  });

  it("handles markdown with code blocks that look like components", () => {
    const source = "Some text\n\n```\n<AgentChart />\n```\n\nMore text";
    const result = splitIntoSegments(source);
    // The <AgentChart /> inside a code block is on a line that starts with <A,
    // so the splitter will treat it as JSX. This is a known limitation —
    // code blocks inside markdown segments are handled by MDX itself.
    // Just verify it doesn't crash.
    expect(result.length).toBeGreaterThan(0);
  });

  it("handles MetricGrid with mixed content from real model output", () => {
    const source = [
      "<MetricGrid columns={3}>",
      '<MetricCard label="Total Comments" value="91" />',
      '<MetricCard label="@USER MENTIONED" value="276.5K" trend="+100%" />',
      '<MetricCard label="Feedback" value="Dryness issue" badge="warning" />',
      "</MetricGrid>",
    ].join("\n");

    const result = splitIntoSegments(source);
    expect(result).toHaveLength(1);
    expect(result[0].type).toBe("jsx");
    expect(result[0].content).toBe(source);
  });
});

// ── extractMdxFencedSegments ────────────────────────────────────────

describe("extractMdxFencedSegments", () => {
  it("extracts JSX from ```mdx fences with surrounding prose", () => {
    const source = [
      "Here is the diagram I created:",
      "",
      "```mdx",
      '<AgentDiagram title="Test" nodes={[]} edges={[]} />',
      "```",
      "",
      "This shows the full pipeline.",
    ].join("\n");

    const result = extractMdxFencedSegments(source);
    expect(result).toHaveLength(3);
    expect(result[0].type).toBe("markdown");
    expect(result[0].content).toContain("Here is the diagram");
    expect(result[1].type).toBe("jsx");
    expect(result[1].content).toContain("<AgentDiagram");
    expect(result[2].type).toBe("markdown");
    expect(result[2].content).toContain("full pipeline");
  });

  it("ignores ```mdx fences without JSX components", () => {
    const source = "```mdx\n# Just a heading\n```";
    const result = extractMdxFencedSegments(source);
    expect(result).toHaveLength(1);
    expect(result[0].type).toBe("markdown");
  });

  it("handles multiple fenced blocks", () => {
    const source = [
      "Intro",
      "```mdx",
      '<Callout type="info">Hello</Callout>',
      "```",
      "Middle prose",
      "```mdx",
      '<MetricCard label="A" value="1" />',
      "```",
      "Outro",
    ].join("\n");

    const result = extractMdxFencedSegments(source);
    expect(result).toHaveLength(5);
    expect(result.filter(s => s.type === "jsx")).toHaveLength(2);
    expect(result.filter(s => s.type === "markdown")).toHaveLength(3);
  });
});

describe("splitIntoSegments with mdx fences", () => {
  it("prose + fenced component + prose produces correct segments", () => {
    const source = [
      "I'll create a comprehensive diagram:",
      "",
      "```mdx",
      "<AgentDiagram",
      '  title="Pipeline"',
      '  nodes={[{ id: "a", label: "A", type: "input" }]}',
      '  edges={[{ from: "a", to: "b" }]}',
      "/>",
      "```",
      "",
      "**Key Features:**",
      "- Data Loading",
      "- Model Training",
    ].join("\n");

    const result = splitIntoSegments(source);
    const jsxSegs = result.filter(s => s.type === "jsx");
    const mdSegs = result.filter(s => s.type === "markdown");

    expect(jsxSegs).toHaveLength(1);
    expect(jsxSegs[0].content).toContain("<AgentDiagram");
    expect(mdSegs.length).toBeGreaterThanOrEqual(1);
    // Prose should be preserved as markdown, not lost
    const allMd = mdSegs.map(s => s.content).join("\n");
    expect(allMd).toContain("Key Features");
  });
});

describe("splitIntoSegments with real agent output", () => {
  it("handles prose + fenced AgentDiagram + prose (real-world pattern)", () => {
    const source = [
      "I'll create a comprehensive visual walkthrough of the Numerai ensemble pipeline.",
      "",
      "```mdx",
      "<AgentDiagram",
      '  title="Numerai Leader Ensemble Pipeline"',
      '  direction="LR"',
      "  nodes={[",
      '    { id: "data_loading", label: "Data Loading", type: "input",',
      '      description: "`load_data()` downloads train.parquet",',
      '      inputs: { features: "ALL_FEATS_UNION (primary + diverse)" } },',
      '    { id: "lgbm", label: "LightGBM", type: "default",',
      '      description: "`train_lgbm()` trains with Huber objective" }',
      "  ]}",
      "  edges={[",
      '    { from: "data_loading", to: "lgbm" }',
      "  ]}",
      "/>",
      "```",
      "",
      "**Key Features:**",
      "- Data Loading fetches parquet files",
      "- LightGBM trains with 3-phase LR schedule",
    ].join("\n");

    const result = splitIntoSegments(source);
    const jsxSegs = result.filter(s => s.type === "jsx");
    const mdSegs = result.filter(s => s.type === "markdown");

    // Should have exactly one JSX segment (the AgentDiagram)
    expect(jsxSegs).toHaveLength(1);
    expect(jsxSegs[0].content).toContain("<AgentDiagram");
    expect(jsxSegs[0].content).toContain("/>");

    // Prose before and after should be preserved
    expect(mdSegs.length).toBeGreaterThanOrEqual(2);
    const allMd = mdSegs.map(s => s.content).join("\n");
    expect(allMd).toContain("comprehensive visual walkthrough");
    expect(allMd).toContain("Key Features");
  });
});

// ── stripHtmlWrapperTags ────────────────────────────────────────────

describe("stripHtmlWrapperTags", () => {
  it("strips bare <div> and </div> tags", () => {
    expect(stripHtmlWrapperTags("<div>\nHello\n</div>")).toBe("\nHello\n");
  });

  it("strips tags with className", () => {
    expect(stripHtmlWrapperTags('<div className="container">\nContent\n</div>')).toBe("\nContent\n");
  });

  it("does not strip opening tags with unknown props", () => {
    const result = stripHtmlWrapperTags('<div id="main">\nContent\n</div>');
    // Opening <div id="main"> is NOT matched (id is not className/class/style)
    // But closing </div> IS matched (bare closing tag)
    expect(result).toContain('<div id="main">');
    expect(result).toContain("Content");
  });

  it("strips section, article, span, etc.", () => {
    const input = "<section>\n<article>\n<span>\nText\n</span>\n</article>\n</section>";
    const result = stripHtmlWrapperTags(input);
    expect(result.trim()).toBe("Text");
  });

  it("does not strip uppercase component tags", () => {
    expect(stripHtmlWrapperTags("<MetricCard />\n<div>\n</div>")).toContain("<MetricCard />");
  });
});

// ── stripReasoningBlocks ────────────────────────────────────────────

describe("stripReasoningBlocks", () => {
  it("strips <think>...</think> blocks", () => {
    expect(stripReasoningBlocks("Hello <think>internal</think> world")).toBe("Hello  world");
  });

  it("strips unclosed reasoning blocks at end", () => {
    expect(stripReasoningBlocks("Hello <thinking>still going")).toBe("Hello");
  });

  it("is case-insensitive", () => {
    expect(stripReasoningBlocks("<THINK>stuff</THINK>rest")).toBe("rest");
  });
});

// ── escapeAmpersandsInJsx ───────────────────────────────────────────

// ── fixMultilineStringsInJsx ────────────────────────────────────────

describe("fixMultilineStringsInJsx", () => {
  it("escapes bare newlines inside JSX string props", () => {
    const input = `<AgentDiagram nodes={[{ id: "a", children: "line1
line2
line3" }]} />`;
    const result = fixMultilineStringsInJsx(input);
    expect(result).toContain('"line1\\nline2\\nline3"');
    expect(result).not.toContain("line1\nline2");
  });

  it("does not touch single-line strings", () => {
    const input = '<AgentDiagram nodes={[{ id: "a", label: "hello world" }]} />';
    expect(fixMultilineStringsInJsx(input)).toBe(input);
  });

  it("does not touch markdown prose", () => {
    const input = "Some text\nMore text\n\n<Callout>hi</Callout>";
    expect(fixMultilineStringsInJsx(input)).toBe(input);
  });

  it("handles escaped quotes inside strings", () => {
    const input = `<AgentDiagram nodes={[{ desc: "line1 \\"quoted\\"
line2" }]} />`;
    const result = fixMultilineStringsInJsx(input);
    expect(result).toContain("\\n");
  });

  it("does not mangle newlines inside paired-tag children", () => {
    // Apostrophe in children text must not start a "string" that escapes
    // newlines across the following tags. Regression: newlines after the
    // apostrophe were being turned into `\\n`, breaking everything up to
    // the next self-closing tag.
    const input = [
      `<Callout type="info">`,
      `Don't forget. This has multiple lines.`,
      `</Callout>`,
      ``,
      `<MetricCard label="x" value={1} />`,
    ].join("\n");
    const result = fixMultilineStringsInJsx(input);
    expect(result).toBe(input);
  });
});

describe("escapeAmpersandsInJsx", () => {
  it("escapes bare & in JSX string props", () => {
    const input = '<MetricCard label="Ben & Jerry\'s" />';
    expect(escapeAmpersandsInJsx(input)).toBe('<MetricCard label="Ben &amp; Jerry\'s" />');
  });

  it("does not escape already-escaped &amp;", () => {
    const input = '<MetricCard label="Ben &amp; Jerry\'s" />';
    expect(escapeAmpersandsInJsx(input)).toBe(input);
  });

  it("does not touch & in markdown prose", () => {
    const input = "Tom & Jerry are great\n\n<Card title=\"test\" />";
    expect(escapeAmpersandsInJsx(input)).toContain("Tom & Jerry");
  });
});

// ── fixBadgeSyntax ──────────────────────────────────────────────────

describe("fixBadgeSyntax", () => {
  it("moves #badge inside preceding string", () => {
    expect(fixBadgeSyntax('"NEWS_SOURCES" #optional')).toBe('"NEWS_SOURCES #optional"');
  });

  it("handles bare value with badge", () => {
    expect(fixBadgeSyntax(": true #optional,")).toContain('"true #optional"');
  });
});

// ── hoistNestedEdges ────────────────────────────────────────────────

describe("hoistNestedEdges", () => {
  it("extracts edges from inside nodes and hoists to top level", () => {
    const input = `<AgentDiagram
nodes={[
{ id: "a", label: "A", edges: [{ to: "b" }] },
{ id: "b", label: "B" }
]}
/>`;
    const result = hoistNestedEdges(input);
    expect(result).toContain('edges={[');
    expect(result).toContain('{ to: "b" }');
    // edges key should be removed from inside the node object
    // (the hoisted edges={[...]} prop is separate from nodes)
    const nodesMatch = result.match(/nodes=\{(\[[\s\S]*?\])\}/);
    expect(nodesMatch).toBeDefined();
    expect(nodesMatch![1]).not.toContain("edges");
  });

  it("does nothing when no nested edges exist", () => {
    const input = '<AgentDiagram nodes={[{ id: "a" }]} edges={[{ from: "a", to: "b" }]} />';
    expect(hoistNestedEdges(input)).toBe(input);
  });
});

// ── Preprocessing pipeline preserves fences ────────────────────────

describe("preprocessing pipeline with mdx fences", () => {
  it("preserves ```mdx fences through the full preprocessing pipeline", () => {
    const source = [
      "Here is the diagram:",
      "",
      "```mdx",
      "<AgentDiagram",
      '  title="Test"',
      '  nodes={[{ id: "a", label: "A & B", type: "input" }]}',
      '  edges={[{ from: "a", to: "b" }]}',
      "/>",
      "```",
      "",
      "Done.",
    ].join("\n");

    // Run the same pipeline as compileMdx
    let cleaned = stripReasoningBlocks(source);
    cleaned = unwrapMdxCodeFences(cleaned);
    // Fences with JSX should be preserved
    expect(cleaned).toContain("```mdx");
    expect(cleaned).toContain("```\n\nDone.");

    // Now splitIntoSegments should extract the fence as JSX
    const segs = splitIntoSegments(cleaned);
    const jsxSegs = segs.filter(s => s.type === "jsx");
    expect(jsxSegs).toHaveLength(1);
    expect(jsxSegs[0].content).toContain("<AgentDiagram");
  });

  it("real test case: full Numerai pipeline content", async () => {
    // This is the exact content from the failing run
    const source = `I'll create a comprehensive visual walkthrough of the Numerai ensemble pipeline in a single AgentDiagram, with all function inputs, outputs, and descriptions in the nodes.

\`\`\`mdx
<AgentDiagram
  title="Numerai Leader Ensemble Pipeline"
  direction="LR"
  nodes={[
    { id: "data_loading", label: "Data Loading", type: "input",
      description: "\`load_data()\` downloads train.parquet, validation.parquet, and feature metadata from NumerAPI",
      inputs: { features: "ALL_FEATS_UNION (primary + diverse)", targets: "args.targets array", meta: "numerai_meta_model (benchmark)" } },
    { id: "model_training", label: "Layer-0 Model Training", type: "default",
      description: "Train 6 model types across primary/diverse feature sets:",
      children: "├── FT-Transformer (Cross-sectional Era Transformer)
            ├── LightGBM (primary & diverse features)
            ├── CatBoost (primary features)
            └── TabPFN (Tabular foundation model)" },
    { id: "lightgbm", label: "LightGBM Training", type: "default",
      description: "\`train_lgbm()\` trains with 3-phase LR schedule and Huber objective",
      inputs: { X: "X_train[PRIMARY_FEATS_WITH_RANK]", y: "y_train[target]" },
      outputs: { model: "LGBMRegressor(gbdtype='gbdt', objective='huber')" } }
  ]}
  edges={[
    { from: "data_loading", to: "model_training" },
    { from: "data_loading", to: "lightgbm" }
  ]}
/>
\`\`\`

**Key Features:**
- **Data Loading** — Fetches train/validation parquet files
- **LightGBM** with Huber loss and 3-phase LR schedule`;

    // Step 1: Check preprocessing preserves fences
    let cleaned = stripReasoningBlocks(source);
    cleaned = unwrapMdxCodeFences(cleaned);
    expect(cleaned).toContain("\`\`\`mdx");

    // Step 2: Check segmentation extracts the fence
    const segs = splitIntoSegments(cleaned);
    const jsxSegs = segs.filter(s => s.type === "jsx");
    expect(jsxSegs.length).toBeGreaterThanOrEqual(1);
    // The JSX content should NOT contain fence markers
    expect(jsxSegs[0].content).not.toContain("\`\`\`");
    expect(jsxSegs[0].content).toContain("<AgentDiagram");

    // Prose should be preserved
    const mdSegs = segs.filter(s => s.type === "markdown");
    const allMd = mdSegs.map(s => s.content).join("\n");
    expect(allMd).toContain("Key Features");
    expect(allMd).toContain("comprehensive visual walkthrough");

    // Step 3: Full compileMdx should succeed (Component not null)
    const result = await compileMdx(source);
    // The JSX might fail to compile (multiline string in children prop),
    // but it should NOT render as a code block — at worst a <pre> fallback
    expect(result.Component).not.toBeNull();

    // Step 4: Verify that splitLines on the extracted JSX produces a single JSX segment
    // (not broken up by the multiline children string)
    const jsxContent = jsxSegs[0].content;
    const lineSegs = splitLines(jsxContent);
    const lineJsx = lineSegs.filter(s => s.type === "jsx");
    // Should have at least one JSX segment containing AgentDiagram
    expect(lineJsx.some(s => s.content.includes("<AgentDiagram"))).toBe(true);
  });

  it("full pipeline: fences survive all preprocessing transforms", () => {
    const source = [
      "I'll create a comprehensive visual walkthrough.",
      "",
      "```mdx",
      "<AgentDiagram",
      '  title="Numerai Leader Ensemble Pipeline"',
      '  direction="LR"',
      "  nodes={[",
      '    { id: "data_loading", label: "Data Loading", type: "input",',
      '      description: "`load_data()` downloads train.parquet, validation.parquet, and feature metadata from NumerAPI",',
      '      inputs: { features: "ALL_FEATS_UNION (primary + diverse)", targets: "args.targets array" } },',
      '    { id: "lightgbm", label: "LightGBM Training", type: "default",',
      '      description: "`train_lgbm()` trains with 3-phase LR schedule and Huber objective",',
      '      inputs: { X: "X_train[PRIMARY_FEATS_WITH_RANK]", y: "y_train[target]" } }',
      "  ]}",
      "  edges={[",
      '    { from: "data_loading", to: "lightgbm" }',
      "  ]}",
      "/>",
      "```",
      "",
      "**Key Features:**",
      "- Data Loading",
      "- LightGBM trains with Huber loss",
    ].join("\n");

    // Simulate the full preprocessing pipeline from compileMdx
    let cleaned = stripReasoningBlocks(source);
    cleaned = unwrapMdxCodeFences(cleaned);
    cleaned = escapeAmpersandsInJsx(cleaned);
    cleaned = fixBadgeSyntax(cleaned);
    cleaned = hoistNestedEdges(cleaned);

    // After preprocessing, fences should still exist
    expect(cleaned).toContain("```mdx");

    // splitIntoSegments should extract JSX
    const segs = splitIntoSegments(cleaned);
    const jsxSegs = segs.filter(s => s.type === "jsx");
    const mdSegs = segs.filter(s => s.type === "markdown");

    expect(jsxSegs.length).toBeGreaterThanOrEqual(1);
    expect(jsxSegs[0].content).toContain("<AgentDiagram");
    // Should NOT contain fence markers in the JSX segment
    expect(jsxSegs[0].content).not.toContain("```");
    // Prose should be preserved
    const allMd = mdSegs.map(s => s.content).join("\n");
    expect(allMd).toContain("Key Features");
  });

  it("escapeAmpersandsInJsx does not break fence markers", () => {
    const source = [
      "```mdx",
      "<AgentDiagram",
      '  nodes={[{ id: "a", label: "A & B" }]}',
      "/>",
      "```",
    ].join("\n");

    const escaped = escapeAmpersandsInJsx(source);
    // Fences must still be intact
    expect(escaped).toMatch(/^```mdx\s*\n/);
    expect(escaped).toMatch(/\n```$/);
    // But & inside JSX string should be escaped
    expect(escaped).toContain("&amp;");
  });

  it("compileMdx renders fenced JSX component (not as code block)", async () => {
    const source = [
      "Here is a callout:",
      "",
      "```mdx",
      '<Callout type="info">',
      "Hello world",
      "</Callout>",
      "```",
      "",
      "That's all.",
    ].join("\n");

    const result = await compileMdx(source);
    expect(result.error).toBeNull();
    expect(result.Component).not.toBeNull();
  });

  it("compileMdx renders a paired-tag Callout with markdown children", async () => {
    // Regression: the segment splitter hands `<Callout>...</Callout>` to
    // evaluateMdx without blank lines around the children, which makes
    // MDX parse the whole block as a paragraph and error out. The
    // compiler retries with padding to produce a rendered component
    // instead of falling back to raw pre.
    const source = [
      "# Title",
      "",
      '<Callout type="info" title="Top Story">',
      "**Bold** content with an apostrophe 's and a long line of text.",
      "</Callout>",
      "",
      "End.",
    ].join("\n");

    const result = await compileMdx(source);
    expect(result.error).toBeNull();
    expect(result.Component).not.toBeNull();
  });
});

describe("padPairedJsxChildren", () => {
  it("adds blank lines around children of paired tags", () => {
    const input = '<Callout type="info">\n**hi**\n</Callout>';
    expect(padPairedJsxChildren(input)).toBe(
      '<Callout type="info">\n\n**hi**\n\n</Callout>',
    );
  });

  it("leaves self-closing tags unchanged", () => {
    const input = '<MetricCard label="x" value={1} />';
    expect(padPairedJsxChildren(input)).toBe(input);
  });

  it("leaves already-padded children unchanged", () => {
    const input = '<Callout>\n\n**hi**\n\n</Callout>';
    expect(padPairedJsxChildren(input)).toBe(input);
  });
});
