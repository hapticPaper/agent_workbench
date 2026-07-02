import { describe, it, expect } from "vitest";
import { join } from "node:path";
import {
  parseNdjsonStream,
  translate,
  claudeBinaryNames,
  claudeFallbackDirs,
} from "./claudeCli";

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

describe("claudeBinaryNames", () => {
  it("includes Windows executable extensions, .exe first", () => {
    const names = claudeBinaryNames("win32");
    expect(names[0]).toBe("claude.exe");
    expect(names).toContain("claude.cmd");
    expect(names).toContain("claude.bat");
  });

  it("uses a plain binary name on Unix", () => {
    expect(claudeBinaryNames("darwin")).toEqual(["claude"]);
    expect(claudeBinaryNames("linux")).toEqual(["claude"]);
  });
});

describe("claudeFallbackDirs", () => {
  it("includes Windows install dirs and omits Unix ones", () => {
    const home = "C:\\Users\\x";
    const dirs = claudeFallbackDirs("win32", home, {
      APPDATA: "C:\\Users\\x\\AppData\\Roaming",
      LOCALAPPDATA: "C:\\Users\\x\\AppData\\Local",
    });
    expect(dirs).toContain(join(home, ".local", "bin"));
    expect(dirs).toContain(join("C:\\Users\\x\\AppData\\Roaming", "npm"));
    expect(dirs).toContain(join("C:\\Users\\x\\AppData\\Local", "Programs", "claude"));
    expect(dirs).not.toContain("/usr/local/bin");
  });

  it("includes Unix install dirs on non-Windows", () => {
    const home = "/Users/x";
    const dirs = claudeFallbackDirs("darwin", home, {});
    expect(dirs).toContain(join(home, ".local", "bin"));
    expect(dirs).toContain("/opt/homebrew/bin");
    expect(dirs).toContain("/usr/local/bin");
  });

  it("skips Windows dirs when env vars are unset", () => {
    const dirs = claudeFallbackDirs("win32", "C:\\Users\\x", {});
    expect(dirs.some((d) => d.endsWith(join("npm")))).toBe(false);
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
