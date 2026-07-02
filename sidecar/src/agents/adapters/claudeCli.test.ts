import { describe, it, expect } from "vitest";
import { parseNdjsonStream, translate, buildCliArgs } from "./claudeCli";

function streamFromChunks(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let i = 0;
  return new ReadableStream({
    pull(controller) {
      if (i >= chunks.length) {
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(chunks[i++]));
    },
  });
}

async function collect<T>(gen: AsyncGenerator<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of gen) out.push(x);
  return out;
}

describe("parseNdjsonStream", () => {
  it("parses one event per line", async () => {
    const stream = streamFromChunks([
      '{"type":"a","v":1}\n{"type":"b","v":2}\n',
    ]);
    const events = await collect(parseNdjsonStream(stream));
    expect(events).toEqual([
      { type: "a", v: 1 },
      { type: "b", v: 2 },
    ]);
  });

  it("handles a line split across chunk boundaries", async () => {
    const stream = streamFromChunks([
      '{"type":"a","v":',
      '1}\n{"type":"b","v":2}',
      "\n",
    ]);
    const events = await collect(parseNdjsonStream(stream));
    expect(events).toEqual([
      { type: "a", v: 1 },
      { type: "b", v: 2 },
    ]);
  });

  it("handles a final line without trailing newline", async () => {
    const stream = streamFromChunks(['{"type":"a"}\n{"type":"b"}']);
    const events = await collect(parseNdjsonStream(stream));
    expect(events).toEqual([{ type: "a" }, { type: "b" }]);
  });

  it("skips malformed lines without throwing", async () => {
    const stream = streamFromChunks([
      '{"type":"a"}\nnot-json\n{"type":"b"}\n',
    ]);
    const events = await collect(parseNdjsonStream(stream));
    expect(events).toEqual([{ type: "a" }, { type: "b" }]);
  });
});

describe("translate", () => {
  it("translates assistant text", () => {
    const out = translate({
      type: "assistant",
      message: { content: [{ type: "text", text: "Hello" }] },
    });
    expect(out).toEqual([{ type: "text", content: "Hello" }]);
  });

  it("translates assistant thinking with reasoning flag", () => {
    const out = translate({
      type: "assistant",
      message: { content: [{ type: "thinking", thinking: "deep thoughts" }] },
    });
    expect(out).toEqual([
      { type: "text", content: "deep thoughts", reasoning: true },
    ]);
  });

  it("translates tool_use as tool_call_observed", () => {
    const out = translate({
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            id: "toolu_123",
            name: "Bash",
            input: { command: "echo hi" },
          },
        ],
      },
    });
    expect(out).toEqual([
      {
        type: "tool_call_observed",
        toolCallId: "toolu_123",
        toolName: "Bash",
        toolInput: { command: "echo hi" },
      },
    ]);
  });

  it("translates user tool_result", () => {
    const out = translate({
      type: "user",
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "toolu_123",
            content: "hi",
            is_error: false,
          },
        ],
      },
    });
    expect(out).toEqual([
      { type: "tool_result", content: "hi", toolCallId: "toolu_123" },
    ]);
  });

  it("stringifies non-string tool_result content", () => {
    const out = translate({
      type: "user",
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "toolu_x",
            content: [{ text: "structured" }],
          },
        ],
      },
    });
    expect(out[0].content).toBe(JSON.stringify([{ text: "structured" }]));
  });

  it("translates result event into done with stats", () => {
    const out = translate({
      type: "result",
      total_cost_usd: 0.42,
      usage: { input_tokens: 100, output_tokens: 50 },
      permission_denials: [{ tool_name: "Bash", tool_input: { command: "rm -rf /" } }],
      stop_reason: "end_turn",
    });
    expect(out).toHaveLength(1);
    expect(out[0].type).toBe("done");
    const stats = JSON.parse(out[0].content!);
    expect(stats.inputTokens).toBe(100);
    expect(stats.outputTokens).toBe(50);
    expect(stats.costUsd).toBe(0.42);
    expect(stats.permissionDenials).toEqual([
      { tool_name: "Bash", tool_input: { command: "rm -rf /" } },
    ]);
  });

  it("ignores system/init, hook, and rate_limit events", () => {
    expect(translate({ type: "system", subtype: "init" })).toEqual([]);
    expect(translate({ type: "system", subtype: "hook_started" })).toEqual([]);
    expect(translate({ type: "rate_limit_event" })).toEqual([]);
    expect(translate(null)).toEqual([]);
    expect(translate("string")).toEqual([]);
  });

  it("emits unknown tool_use ids with a generated UUID", () => {
    const out = translate({
      type: "assistant",
      message: {
        content: [{ type: "tool_use", name: "X", input: {} }],
      },
    });
    expect(out).toHaveLength(1);
    expect(out[0].toolCallId).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("buildCliArgs", () => {
  const base = {
    model: "default",
    messages: [{ role: "user" as const, content: "do the thing" }],
  };

  it("builds base flags with the prompt as the last positional arg", () => {
    const args = buildCliArgs({ ...base });
    expect(args).toEqual([
      "-p",
      "--output-format", "stream-json",
      "--verbose",
      "--permission-mode", "bypassPermissions",
      "do the thing",
    ]);
  });

  it("omits --model for the default alias and includes it otherwise", () => {
    expect(buildCliArgs({ ...base })).not.toContain("--model");
    const args = buildCliArgs({ ...base, model: "opus" });
    expect(args[args.indexOf("--model") + 1]).toBe("opus");
  });

  it("maps effort to --effort, omitting the default sentinel", () => {
    expect(buildCliArgs({ ...base })).not.toContain("--effort");
    expect(buildCliArgs({ ...base, effort: "default" })).not.toContain("--effort");
    const args = buildCliArgs({ ...base, effort: "xhigh" });
    expect(args[args.indexOf("--effort") + 1]).toBe("xhigh");
  });

  it("passes the system prompt tmpfile", () => {
    const args = buildCliArgs({ ...base }, "/tmp/x/system-prompt.txt");
    expect(args[args.indexOf("--append-system-prompt-file") + 1]).toBe(
      "/tmp/x/system-prompt.txt",
    );
  });

  it("forwards MCP servers as strict --mcp-config JSON, stripping enabled", () => {
    const args = buildCliArgs({
      ...base,
      mcpServers: {
        playwright: {
          command: "/usr/local/bin/node",
          args: ["/x/cli.js"],
          env: {},
          enabled: true,
        },
      },
    });
    expect(args).toContain("--strict-mcp-config");
    const json = JSON.parse(args[args.indexOf("--mcp-config") + 1]);
    expect(json).toEqual({
      mcpServers: {
        playwright: { command: "/usr/local/bin/node", args: ["/x/cli.js"] },
      },
    });
    // Prompt must still be the final positional argument.
    expect(args[args.length - 1]).toBe("do the thing");
  });

  it("keeps non-empty server env and omits MCP flags with no servers", () => {
    const args = buildCliArgs({
      ...base,
      mcpServers: {
        s: { command: "cmd", args: [], env: { FOO: "1" }, enabled: true },
      },
    });
    const json = JSON.parse(args[args.indexOf("--mcp-config") + 1]);
    expect(json.mcpServers.s.env).toEqual({ FOO: "1" });

    const none = buildCliArgs({ ...base, mcpServers: {} });
    expect(none).not.toContain("--mcp-config");
    expect(none).not.toContain("--strict-mcp-config");
  });
});

describe("buildCliArgs sessions", () => {
  const base = {
    model: "default",
    messages: [{ role: "user" as const, content: "first question" }],
  };

  it("pins new sessions with --session-id", () => {
    const args = buildCliArgs({ ...base, sessionId: "uuid-1" });
    expect(args[args.indexOf("--session-id") + 1]).toBe("uuid-1");
    expect(args).not.toContain("--resume");
  });

  it("resumes with --resume and sends only the newest user message", () => {
    const args = buildCliArgs({
      ...base,
      sessionId: "uuid-1",
      resumeSessionId: "uuid-1",
      messages: [
        { role: "user" as const, content: "first question" },
        { role: "assistant" as const, content: "first answer" },
        { role: "user" as const, content: "the follow-up" },
      ],
    });
    expect(args[args.indexOf("--resume") + 1]).toBe("uuid-1");
    expect(args).not.toContain("--session-id");
    expect(args[args.length - 1]).toBe("the follow-up");
  });

  it("sends the first user message on fresh sessions", () => {
    const args = buildCliArgs({ ...base, sessionId: "uuid-1" });
    expect(args[args.length - 1]).toBe("first question");
  });
});

describe("buildCliArgs chrome integration", () => {
  const base = {
    model: "default",
    messages: [{ role: "user" as const, content: "hi" }],
  };

  it("adds --chrome only when enabled", () => {
    expect(buildCliArgs({ ...base })).not.toContain("--chrome");
    expect(buildCliArgs({ ...base, chromeIntegration: true })).toContain("--chrome");
  });
});
