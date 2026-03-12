import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import type { AdapterRunOptions } from "../src/agents/adapter";

async function collect<T>(gen: AsyncGenerator<T>): Promise<T[]> {
  const results: T[] = [];
  for await (const item of gen) results.push(item);
  return results;
}

/**
 * Build an OpenAI-compatible SSE stream from an array of data payloads.
 */
function makeSseStream(payloads: (object | "[DONE]")[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const lines = payloads
    .map((p) => `data: ${p === "[DONE]" ? "[DONE]" : JSON.stringify(p)}\n\n`)
    .join("");
  return new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(lines));
      controller.close();
    },
  });
}

const baseOptions: AdapterRunOptions = {
  model: "qwen/qwen3.5-9b",
  messages: [{ role: "user", content: "Fetch hackernews" }],
  systemPrompt: "You are helpful.",
  tools: [
    {
      name: "fetch",
      description: "Fetch a URL",
      inputSchema: {
        type: "object",
        properties: { url: { type: "string" } },
        required: ["url"],
      },
    },
  ],
};

describe("LMStudioAdapter — tools in request body", () => {
  let capturedBody: Record<string, unknown> | null = null;
  let originalFetch: typeof fetch;

  beforeEach(() => {
    capturedBody = null;
    originalFetch = globalThis.fetch;
    globalThis.fetch = async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBody = JSON.parse(init?.body as string ?? "{}");
      const stream = makeSseStream([
        { choices: [{ delta: { content: "Hello" }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } },
        "[DONE]",
      ]);
      return new Response(stream, { status: 200 });
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test("includes tools array in request body", async () => {
    const { LMStudioAdapter } = await import("../src/agents/adapters/lmstudio");
    const adapter = new LMStudioAdapter();
    await collect(adapter.run(baseOptions));

    expect(capturedBody?.tools).toBeDefined();
    const tools = capturedBody?.tools as Array<{ type: string; function: { name: string } }>;
    expect(tools[0].type).toBe("function");
    expect(tools[0].function.name).toBe("fetch");
  });

  test("omits tools when none provided", async () => {
    const { LMStudioAdapter } = await import("../src/agents/adapters/lmstudio");
    const adapter = new LMStudioAdapter();
    await collect(adapter.run({ ...baseOptions, tools: undefined }));

    expect(capturedBody?.tools).toBeUndefined();
  });
});

describe("LMStudioAdapter — streaming tool call accumulation", () => {
  let originalFetch: typeof fetch;

  beforeEach(() => { originalFetch = globalThis.fetch; });
  afterEach(() => { globalThis.fetch = originalFetch; });

  test("accumulates fragmented tool call arguments across SSE chunks", async () => {
    // Arguments arrive as fragments: '{"url"' + ':"https' + '://hn.algolia.com"}'
    globalThis.fetch = async () => {
      const stream = makeSseStream([
        { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_abc", type: "function", function: { name: "fetch", arguments: "" } }] }, finish_reason: null }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"url"' } }] }, finish_reason: null }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: ':"https://hn.algolia.com"}' } }] }, finish_reason: "tool_calls" }], usage: { prompt_tokens: 80, completion_tokens: 30 } },
        "[DONE]",
      ]);
      return new Response(stream, { status: 200 });
    };

    const { LMStudioAdapter } = await import("../src/agents/adapters/lmstudio");
    const adapter = new LMStudioAdapter();
    const events = await collect(adapter.run(baseOptions));

    const toolCallEvents = events.filter((e) => e.type === "tool_call");
    expect(toolCallEvents).toHaveLength(1);
    expect(toolCallEvents[0].toolName).toBe("fetch");
    expect(toolCallEvents[0].toolInput).toEqual({ url: "https://hn.algolia.com" });
    expect(toolCallEvents[0].toolCallId).toBe("call_abc");
  });

  test("done event has stopReason 'tool_calls' when finish_reason is tool_calls", async () => {
    globalThis.fetch = async () => {
      const stream = makeSseStream([
        { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_abc", type: "function", function: { name: "fetch", arguments: '{"url":"https://example.com"}' } }] }, finish_reason: "tool_calls" }], usage: { prompt_tokens: 50, completion_tokens: 20 } },
        "[DONE]",
      ]);
      return new Response(stream, { status: 200 });
    };

    const { LMStudioAdapter } = await import("../src/agents/adapters/lmstudio");
    const adapter = new LMStudioAdapter();
    const events = await collect(adapter.run(baseOptions));

    const doneEvent = events.find((e) => e.type === "done");
    const stats = JSON.parse(doneEvent!.content ?? "{}");
    expect(stats.stopReason).toBe("tool_calls");
  });

  test("flushes tool calls at stream end when no explicit finish_reason: 'tool_calls'", async () => {
    // Some LM Studio versions don't send finish_reason: "tool_calls" separately
    globalThis.fetch = async () => {
      const stream = makeSseStream([
        { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_xyz", type: "function", function: { name: "fetch", arguments: '{"url":"https://example.com"}' } }] }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 40, completion_tokens: 15 } },
        "[DONE]",
      ]);
      return new Response(stream, { status: 200 });
    };

    const { LMStudioAdapter } = await import("../src/agents/adapters/lmstudio");
    const adapter = new LMStudioAdapter();
    const events = await collect(adapter.run(baseOptions));

    const toolCallEvents = events.filter((e) => e.type === "tool_call");
    expect(toolCallEvents).toHaveLength(1);
    expect(toolCallEvents[0].toolName).toBe("fetch");
    expect(toolCallEvents[0].toolInput).toEqual({ url: "https://example.com" });
    expect(toolCallEvents[0].toolCallId).toBe("call_xyz");

    const doneEvent = events.find((e) => e.type === "done");
    const stats = JSON.parse(doneEvent!.content ?? "{}");
    expect(stats.stopReason).toBe("tool_calls");
  });
});

describe("LMStudioAdapter — multi-turn message serialization", () => {
  let capturedBody: Record<string, unknown> | null = null;
  let originalFetch: typeof fetch;

  beforeEach(() => {
    capturedBody = null;
    originalFetch = globalThis.fetch;
    globalThis.fetch = async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBody = JSON.parse(init?.body as string ?? "{}");
      const stream = makeSseStream([
        { choices: [{ delta: { content: "Done." }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } },
        "[DONE]",
      ]);
      return new Response(stream, { status: 200 });
    };
  });

  afterEach(() => { globalThis.fetch = originalFetch; });

  test("serializes assistant message with tool_calls in OpenAI format", async () => {
    const { LMStudioAdapter } = await import("../src/agents/adapters/lmstudio");
    const adapter = new LMStudioAdapter();

    await collect(adapter.run({
      ...baseOptions,
      messages: [
        { role: "user", content: "Fetch the page" },
        {
          role: "assistant",
          content: "",
          toolCalls: [{ id: "call_1", name: "fetch", input: { url: "https://example.com" } }],
        },
        { role: "tool", content: "<html>Hi</html>", toolCallId: "call_1" },
      ],
    }));

    const messages = capturedBody?.messages as Array<Record<string, unknown>>;
    const assistantMsg = messages.find((m) => m.role === "assistant" && m.tool_calls);
    expect(assistantMsg).toBeDefined();
    const toolCalls = assistantMsg!.tool_calls as Array<{ id: string; type: string; function: { name: string; arguments: string } }>;
    expect(toolCalls[0].id).toBe("call_1");
    expect(toolCalls[0].type).toBe("function");
    expect(toolCalls[0].function.name).toBe("fetch");
    // arguments must be a JSON string, not an object
    expect(typeof toolCalls[0].function.arguments).toBe("string");
    expect(JSON.parse(toolCalls[0].function.arguments)).toEqual({ url: "https://example.com" });
  });

  test("serializes tool result with tool_call_id in OpenAI format", async () => {
    const { LMStudioAdapter } = await import("../src/agents/adapters/lmstudio");
    const adapter = new LMStudioAdapter();

    await collect(adapter.run({
      ...baseOptions,
      messages: [
        { role: "user", content: "Fetch" },
        {
          role: "assistant",
          content: "",
          toolCalls: [{ id: "call_1", name: "fetch", input: { url: "https://example.com" } }],
        },
        { role: "tool", content: "<html>Hi</html>", toolCallId: "call_1" },
      ],
    }));

    const messages = capturedBody?.messages as Array<Record<string, unknown>>;
    const toolMsg = messages.find((m) => m.role === "tool");
    expect(toolMsg).toBeDefined();
    expect(toolMsg!.content).toBe("<html>Hi</html>");
    expect(toolMsg!.tool_call_id).toBe("call_1");
  });
});
