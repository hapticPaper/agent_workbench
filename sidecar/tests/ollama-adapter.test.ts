import { describe, expect, test, mock, beforeEach, afterEach } from "bun:test";
import type { AdapterRunOptions } from "../src/agents/adapter";

/**
 * Helper — collects all events from an async generator into an array.
 */
async function collect<T>(gen: AsyncGenerator<T>): Promise<T[]> {
  const results: T[] = [];
  for await (const item of gen) results.push(item);
  return results;
}

/**
 * Build a minimal Ollama NDJSON stream from an array of chunks.
 * Each chunk is a line of JSON. Final chunk has done:true.
 */
function makeOllamaStream(chunks: object[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const lines = chunks.map((c) => JSON.stringify(c) + "\n").join("");
  return new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(lines));
      controller.close();
    },
  });
}

const baseOptions: AdapterRunOptions = {
  model: "qwen2.5:7b",
  messages: [{ role: "user", content: "What is the weather in Paris?" }],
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

describe("OllamaAdapter — tools in request body", () => {
  let capturedBody: Record<string, unknown> | null = null;
  let originalFetch: typeof fetch;

  beforeEach(() => {
    capturedBody = null;
    originalFetch = globalThis.fetch;
    globalThis.fetch = async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBody = JSON.parse(init?.body as string ?? "{}");
      // Return a plain text response with no tool calls
      const stream = makeOllamaStream([
        { message: { role: "assistant", content: "Hello" }, done: false },
        { message: { role: "assistant", content: "" }, done: true, prompt_eval_count: 10, eval_count: 5 },
      ]);
      return new Response(stream, { status: 200 });
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test("includes tools array in request body", async () => {
    const { OllamaAdapter } = await import("../src/agents/adapters/ollama");
    const adapter = new OllamaAdapter();
    await collect(adapter.run(baseOptions));

    expect(capturedBody?.tools).toBeDefined();
    expect(Array.isArray(capturedBody?.tools)).toBe(true);
    const tools = capturedBody?.tools as Array<{ type: string; function: { name: string } }>;
    expect(tools[0].type).toBe("function");
    expect(tools[0].function.name).toBe("fetch");
  });

  test("omits tools field when no tools provided", async () => {
    const { OllamaAdapter } = await import("../src/agents/adapters/ollama");
    const adapter = new OllamaAdapter();
    const optionsWithoutTools = { ...baseOptions, tools: undefined };
    await collect(adapter.run(optionsWithoutTools));

    expect(capturedBody?.tools).toBeUndefined();
  });
});

describe("OllamaAdapter — tool_call response parsing", () => {
  let originalFetch: typeof fetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test("yields tool_call event when final chunk contains tool_calls", async () => {
    globalThis.fetch = async () => {
      const stream = makeOllamaStream([
        { message: { role: "assistant", content: "" }, done: false },
        {
          message: {
            role: "assistant",
            content: "",
            tool_calls: [{ function: { name: "fetch", arguments: { url: "https://example.com" } } }],
          },
          done: true,
          prompt_eval_count: 50,
          eval_count: 20,
        },
      ]);
      return new Response(stream, { status: 200 });
    };

    const { OllamaAdapter } = await import("../src/agents/adapters/ollama");
    const adapter = new OllamaAdapter();
    const events = await collect(adapter.run(baseOptions));

    const toolCallEvents = events.filter((e) => e.type === "tool_call");
    expect(toolCallEvents).toHaveLength(1);
    expect(toolCallEvents[0].toolName).toBe("fetch");
    expect(toolCallEvents[0].toolInput).toEqual({ url: "https://example.com" });
    expect(typeof toolCallEvents[0].toolCallId).toBe("string");
    expect(toolCallEvents[0].toolCallId!.length).toBeGreaterThan(0);
  });

  test("done event has stopReason 'tool_calls' when tool_calls present", async () => {
    globalThis.fetch = async () => {
      const stream = makeOllamaStream([
        {
          message: {
            role: "assistant",
            content: "",
            tool_calls: [{ function: { name: "fetch", arguments: { url: "https://example.com" } } }],
          },
          done: true,
          prompt_eval_count: 50,
          eval_count: 20,
        },
      ]);
      return new Response(stream, { status: 200 });
    };

    const { OllamaAdapter } = await import("../src/agents/adapters/ollama");
    const adapter = new OllamaAdapter();
    const events = await collect(adapter.run(baseOptions));

    const doneEvent = events.find((e) => e.type === "done");
    expect(doneEvent).toBeDefined();
    const stats = JSON.parse(doneEvent!.content ?? "{}");
    expect(stats.stopReason).toBe("tool_calls");
  });

  test("done event has stopReason 'end_turn' when no tool_calls", async () => {
    globalThis.fetch = async () => {
      const stream = makeOllamaStream([
        { message: { role: "assistant", content: "Paris is 22°C." }, done: false },
        { message: { role: "assistant", content: "" }, done: true, prompt_eval_count: 30, eval_count: 15 },
      ]);
      return new Response(stream, { status: 200 });
    };

    const { OllamaAdapter } = await import("../src/agents/adapters/ollama");
    const adapter = new OllamaAdapter();
    const events = await collect(adapter.run(baseOptions));

    const doneEvent = events.find((e) => e.type === "done");
    const stats = JSON.parse(doneEvent!.content ?? "{}");
    expect(stats.stopReason).toBe("end_turn");
  });
});

describe("OllamaAdapter — multi-turn message serialization", () => {
  let capturedBody: Record<string, unknown> | null = null;
  let originalFetch: typeof fetch;

  beforeEach(() => {
    capturedBody = null;
    originalFetch = globalThis.fetch;
    globalThis.fetch = async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBody = JSON.parse(init?.body as string ?? "{}");
      const stream = makeOllamaStream([
        { message: { role: "assistant", content: "Done." }, done: false },
        { message: { role: "assistant", content: "" }, done: true, prompt_eval_count: 10, eval_count: 5 },
      ]);
      return new Response(stream, { status: 200 });
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test("serializes assistant message with tool_calls correctly", async () => {
    const { OllamaAdapter } = await import("../src/agents/adapters/ollama");
    const adapter = new OllamaAdapter();

    const multiTurnOptions: AdapterRunOptions = {
      ...baseOptions,
      messages: [
        { role: "user", content: "Fetch the page" },
        {
          role: "assistant",
          content: "",
          toolCalls: [{ id: "call_1", name: "fetch", input: { url: "https://example.com" } }],
        },
        { role: "tool", content: "<html>Example</html>", toolCallId: "call_1" },
      ],
    };

    await collect(adapter.run(multiTurnOptions));

    const messages = capturedBody?.messages as Array<Record<string, unknown>>;
    const assistantMsg = messages.find((m) => m.role === "assistant" && m.tool_calls);
    expect(assistantMsg).toBeDefined();
    const toolCalls = assistantMsg!.tool_calls as Array<{ function: { name: string; arguments: unknown } }>;
    expect(toolCalls[0].function.name).toBe("fetch");
    expect(toolCalls[0].function.arguments).toEqual({ url: "https://example.com" });
  });

  test("serializes tool result message correctly (no tool_call_id for Ollama)", async () => {
    const { OllamaAdapter } = await import("../src/agents/adapters/ollama");
    const adapter = new OllamaAdapter();

    const multiTurnOptions: AdapterRunOptions = {
      ...baseOptions,
      messages: [
        { role: "user", content: "Fetch the page" },
        {
          role: "assistant",
          content: "",
          toolCalls: [{ id: "call_1", name: "fetch", input: { url: "https://example.com" } }],
        },
        { role: "tool", content: "<html>Example</html>", toolCallId: "call_1" },
      ],
    };

    await collect(adapter.run(multiTurnOptions));

    const messages = capturedBody?.messages as Array<Record<string, unknown>>;
    const toolMsg = messages.find((m) => m.role === "tool");
    expect(toolMsg).toBeDefined();
    expect(toolMsg!.content).toBe("<html>Example</html>");
    // Ollama does not use tool_call_id
    expect(toolMsg!.tool_call_id).toBeUndefined();
  });
});
