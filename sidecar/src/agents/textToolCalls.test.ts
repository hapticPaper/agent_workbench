import { describe, it, expect } from "vitest";
import { TEXT_TOOL_CALL_PATTERNS } from "./textToolCalls";

function extractAll(text: string) {
  const calls = [];
  for (const pattern of TEXT_TOOL_CALL_PATTERNS) {
    calls.push(...pattern.extract(text));
  }
  return calls;
}

describe("xml-tool-call pattern", () => {
  it("extracts Qwen-style XML tool call", () => {
    const text = `<tool_call>
<function=browser_click>
<parameter=element>
Videos filter button
</parameter>
<parameter=ref>
e53
</parameter>
</function>
</tool_call>`;

    const calls = extractAll(text);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      name: "browser_click",
      input: { element: "Videos filter button", ref: "e53" },
    });
  });

  it("extracts tool call with no parameters", () => {
    const text = `<tool_call>
<function=browser_snapshot>
</function>
</tool_call>`;

    const calls = extractAll(text);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({ name: "browser_snapshot", input: {} });
  });

  it("extracts multiple tool calls in one response", () => {
    const text = `Think text.
<tool_call><function=first><parameter=x>1</parameter></function></tool_call>
Between.
<tool_call><function=second><parameter=y>2</parameter></function></tool_call>`;

    const calls = extractAll(text);
    expect(calls).toHaveLength(2);
    expect(calls[0].name).toBe("first");
    expect(calls[1].name).toBe("second");
  });

  it("extracts tool call inside <think> block", () => {
    const text = `<think>Let me click.
<tool_call>
<function=browser_click>
<parameter=ref>e53</parameter>
</function>
</tool_call></think>`;

    const calls = extractAll(text);
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("browser_click");
  });

  it("parses JSON values in parameters", () => {
    const text = `<tool_call>
<function=query>
<parameter=filters>{"status": "active", "limit": 10}</parameter>
</function>
</tool_call>`;

    const calls = extractAll(text);
    expect(calls[0].input.filters).toEqual({ status: "active", limit: 10 });
  });

  it("ignores malformed tool_call (missing function tag)", () => {
    const text = `<tool_call>just some text</tool_call>`;
    expect(extractAll(text)).toHaveLength(0);
  });

  it("handles numeric/boolean parameter values as JSON", () => {
    const text = `<tool_call>
<function=test>
<parameter=count>42</parameter>
<parameter=enabled>true</parameter>
</function>
</tool_call>`;

    const calls = extractAll(text);
    expect(calls[0].input).toEqual({ count: 42, enabled: true });
  });
});

describe("json-tool-call pattern", () => {
  it("extracts JSON tool call inside <tool_call> wrapper", () => {
    const text = `<tool_call>{"name": "fetch", "arguments": {"url": "https://example.com"}}</tool_call>`;
    const calls = extractAll(text);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      name: "fetch",
      input: { url: "https://example.com" },
    });
  });

  it("accepts `input` or `parameters` as argument key", () => {
    const text1 = `<tool_call>{"name": "a", "input": {"x": 1}}</tool_call>`;
    const text2 = `<tool_call>{"name": "b", "parameters": {"y": 2}}</tool_call>`;

    expect(extractAll(text1)[0].input).toEqual({ x: 1 });
    expect(extractAll(text2)[0].input).toEqual({ y: 2 });
  });

  it("does not double-match XML format (xml pattern already claimed it)", () => {
    // JSON pattern must skip bodies that start with <
    const text = `<tool_call><function=x></function></tool_call>`;
    const calls = TEXT_TOOL_CALL_PATTERNS.find((p) => p.id === "json-tool-call")!.extract(text);
    expect(calls).toHaveLength(0);
  });
});

describe("pattern safety", () => {
  it("does not extract anything from plain markdown", () => {
    const text = `# Report\n\nSome analysis here. No tool calls.\n\n\`\`\`json\n{"name": "data", "arguments": {}}\n\`\`\``;
    expect(extractAll(text)).toHaveLength(0);
  });

  it("does not extract from JSON in MDX component data prop", () => {
    const text = `<AgentChart data={[{ name: "fetch", value: 100 }]} />`;
    expect(extractAll(text)).toHaveLength(0);
  });
});
