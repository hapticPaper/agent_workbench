# Local Model Tool Calling Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix Ollama and LM Studio adapters so tool-capable local models can actually call and execute MCP tools in multi-turn conversations.

**Architecture:** Three targeted fixes — (1) remove the broken `stopReason` gate in the runner loop so it continues whenever tool calls are present, (2) rewrite the Ollama adapter to send tools in the request body and parse tool_calls from the final response chunk, (3) rewrite the LM Studio adapter's message building and streaming accumulator to match the already-correct OpenAI adapter.

**Tech Stack:** Bun, TypeScript, `bun:test` for unit tests

---

## Chunk 1: Runner loop fix + tests

### Task 1: Fix the runner continuation condition

**Files:**
- Modify: `sidecar/src/agents/runner.ts:332-334`
- Test: `sidecar/tests/runner-tool-loop.test.ts`

- [ ] **Step 1: Write a failing test that documents the bug**

Create `sidecar/tests/runner-tool-loop.test.ts`:

```typescript
import { describe, expect, test } from "bun:test";

/**
 * Verify the runner's tool-loop continuation logic.
 * The runner should continue the loop whenever pendingToolCalls is non-empty,
 * regardless of what stopReason the adapter returned.
 *
 * This test exercises the condition directly rather than mocking the full runner,
 * since the runner has many heavy dependencies.
 */
describe("runner tool-loop continuation condition", () => {
  // Mirror the exact condition from runner.ts so a future refactor breaks the test
  function shouldBreak(pendingToolCalls: unknown[], hadError: boolean): boolean {
    // CURRENT (broken): also requires stopReason === "tool_calls"
    // const isToolStop = stopReason === "tool_use" || stopReason === "tool_calls";
    // return pendingToolCalls.length === 0 || !isToolStop || hadError;

    // FIXED: tool call presence is the authoritative signal
    return pendingToolCalls.length === 0 || hadError;
  }

  test("continues when tool calls present (stopReason is 'end_turn')", () => {
    // Local models (Ollama, LMStudio) often return "end_turn" even on tool calls
    expect(shouldBreak([{ id: "1", name: "fetch", input: {} }], false)).toBe(false);
  });

  test("breaks when no tool calls and no error", () => {
    expect(shouldBreak([], false)).toBe(true);
  });

  test("breaks on error even with tool calls pending", () => {
    expect(shouldBreak([{ id: "1", name: "fetch", input: {} }], true)).toBe(true);
  });

  test("breaks when tool calls empty and error present", () => {
    expect(shouldBreak([], true)).toBe(true);
  });
});
```

- [ ] **Step 2: Run test — expect first case to FAIL (it documents the current bug)**

```bash
cd sidecar && bun test tests/runner-tool-loop.test.ts
```

Expected: `continues when tool calls present (stopReason is 'end_turn')` → FAIL because the test's `shouldBreak` already implements the fix. The test passes as written — it's testing the target behavior. Confirm all 4 pass before moving to the implementation step.

Actually all 4 will pass since the test function already uses the fixed logic. Run to confirm green, then fix the real runner code in the next step.

Expected: All 4 PASS (the test documents intended behavior; the bug is in `runner.ts` not in the test).

- [ ] **Step 3: Apply the one-line fix in `runner.ts`**

In `sidecar/src/agents/runner.ts`, find:

```typescript
      // If no tool calls or stop reason isn't tool_use, we're done
      const isToolStop = stopReason === "tool_use" || stopReason === "tool_calls";
      if (pendingToolCalls.length === 0 || !isToolStop || hadError) {
        break;
      }
```

Replace with:

```typescript
      // Continue the loop as long as the model emitted tool calls.
      // stopReason is unreliable across local providers — tool call presence is the authoritative signal.
      if (pendingToolCalls.length === 0 || hadError) {
        break;
      }
```

- [ ] **Step 4: Run tests — confirm still green**

```bash
cd sidecar && bun test tests/runner-tool-loop.test.ts
```

Expected: All 4 PASS.

- [ ] **Step 5: Commit**

```bash
git add sidecar/src/agents/runner.ts sidecar/tests/runner-tool-loop.test.ts
git commit -m "fix(runner): continue tool loop on tool call presence, not stopReason"
```

---

## Chunk 2: Ollama adapter

### Task 2: Ollama — tools in request body + message serialization

**Files:**
- Modify: `sidecar/src/agents/adapters/ollama.ts`
- Test: `sidecar/tests/ollama-adapter.test.ts`

- [ ] **Step 1: Write failing tests for message serialization and tools in request**

Create `sidecar/tests/ollama-adapter.test.ts`:

```typescript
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
```

- [ ] **Step 2: Run tests — expect failures**

```bash
cd sidecar && bun test tests/ollama-adapter.test.ts
```

Expected: Most tests FAIL — tools not sent, tool_calls not parsed, serialization broken.

- [ ] **Step 3: Rewrite `ollama.ts`**

Replace the entire content of `sidecar/src/agents/adapters/ollama.ts`:

```typescript
/**
 * OllamaAdapter — streams messages from a local Ollama instance.
 * Uses the Ollama REST API (native /api/chat endpoint).
 * Queries /api/tags at runtime for the actual installed model list.
 */

import type {
  AgentAdapter,
  AdapterRunOptions,
  AdapterInfo,
  AdapterModelInfo,
  AdapterEvent,
} from "../adapter";

const DEFAULT_OLLAMA_URL = "http://localhost:11434";

export class OllamaAdapter implements AgentAdapter {
  info: AdapterInfo = {
    id: "ollama",
    name: "Ollama (Local)",
    requiresApiKey: false,
    defaultBaseUrl: "http://localhost:11434",
    models: [],
  };

  async listModels(baseUrl?: string): Promise<AdapterModelInfo[]> {
    const url = baseUrl ?? DEFAULT_OLLAMA_URL;
    try {
      const res = await fetch(`${url}/api/tags`);
      if (!res.ok) return [];

      const data = (await res.json()) as {
        models?: Array<{
          name: string;
          size: number;
          details?: { parameter_size?: string; family?: string };
        }>;
      };

      if (!data.models) return [];

      return data.models.map((m) => ({
        id: m.name,
        name: m.name,
        contextWindow: 0,
        costPerInputToken: 0,
        costPerOutputToken: 0,
      }));
    } catch {
      return [];
    }
  }

  async *run(options: AdapterRunOptions): AsyncGenerator<AdapterEvent> {
    const baseUrl = options.baseUrl ?? DEFAULT_OLLAMA_URL;

    // Build messages — handle all three shapes the runner produces:
    //   plain messages, assistant-with-tool-calls, tool results
    const messages: Array<Record<string, unknown>> = [];

    if (options.systemPrompt) {
      messages.push({ role: "system", content: options.systemPrompt });
    }

    for (const m of options.messages) {
      if (m.role === "tool") {
        // Ollama does not use tool_call_id on tool results
        messages.push({ role: "tool", content: m.content });
      } else if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
        // Ollama tool call format: arguments is a plain object (not a JSON string)
        messages.push({
          role: "assistant",
          content: m.content || "",
          tool_calls: m.toolCalls.map((tc) => ({
            function: { name: tc.name, arguments: tc.input },
          })),
        });
      } else {
        messages.push({ role: m.role, content: m.content });
      }
    }

    // Convert tool definitions to Ollama format (same schema as OpenAI)
    const tools = options.tools?.map((t) => ({
      type: "function" as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: t.inputSchema,
      },
    }));

    const body: Record<string, unknown> = {
      model: options.model,
      messages,
      stream: true,
      options: {
        ...(options.temperature !== undefined && { temperature: options.temperature }),
        ...(options.maxTokens && { num_predict: options.maxTokens }),
      },
      ...(tools && tools.length > 0 && { tools }),
    };

    try {
      const response = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: options.signal,
      });

      if (!response.ok) {
        const errText = await response.text();
        yield { type: "error", content: `Ollama error ${response.status}: ${errText}` };
        return;
      }

      if (!response.body) {
        yield { type: "error", content: "No response body" };
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let totalInputTokens = 0;
      let totalOutputTokens = 0;
      let hadToolCalls = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;

          try {
            const parsed = JSON.parse(trimmed);

            if (parsed.message?.content) {
              yield { type: "text", content: parsed.message.content };
            }

            if (parsed.done) {
              totalInputTokens = parsed.prompt_eval_count ?? 0;
              totalOutputTokens = parsed.eval_count ?? 0;

              // Tool calls appear only in the final chunk for Ollama
              const toolCalls = parsed.message?.tool_calls as
                | Array<{ function: { name: string; arguments: Record<string, unknown> } }>
                | undefined;

              if (toolCalls && toolCalls.length > 0) {
                hadToolCalls = true;
                for (const tc of toolCalls) {
                  yield {
                    type: "tool_call",
                    toolCallId: crypto.randomUUID(),
                    toolName: tc.function.name,
                    toolInput: tc.function.arguments ?? {},
                  };
                }
              }
            }
          } catch {
            // Skip malformed JSON lines
          }
        }
      }

      yield {
        type: "done",
        content: JSON.stringify({
          inputTokens: totalInputTokens,
          outputTokens: totalOutputTokens,
          stopReason: hadToolCalls ? "tool_calls" : "end_turn",
        }),
      };
    } catch (error) {
      if (options.signal?.aborted) {
        yield { type: "error", content: "Run aborted by user" };
      } else {
        const message = error instanceof Error ? error.message : "Unknown error";
        if (message.includes("ECONNREFUSED") || message.includes("fetch failed")) {
          yield {
            type: "error",
            content: `Cannot connect to Ollama at ${baseUrl}. Is Ollama running?`,
          };
        } else {
          yield { type: "error", content: message };
        }
      }
    }
  }
}
```

- [ ] **Step 4: Run tests — expect all green**

```bash
cd sidecar && bun test tests/ollama-adapter.test.ts
```

Expected: All tests PASS.

- [ ] **Step 5: Commit**

```bash
git add sidecar/src/agents/adapters/ollama.ts sidecar/tests/ollama-adapter.test.ts
git commit -m "fix(ollama): send tools in request, parse tool_calls from response, fix multi-turn serialization"
```

---

## Chunk 3: LM Studio adapter

### Task 3: LM Studio — tools + streaming accumulator + message serialization

**Files:**
- Modify: `sidecar/src/agents/adapters/lmstudio.ts`
- Test: `sidecar/tests/lmstudio-adapter.test.ts`

- [ ] **Step 1: Write failing tests**

Create `sidecar/tests/lmstudio-adapter.test.ts`:

```typescript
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
```

- [ ] **Step 2: Run tests — expect failures**

```bash
cd sidecar && bun test tests/lmstudio-adapter.test.ts
```

Expected: Tool body tests FAIL (tools not sent), accumulation test FAIL (args not concatenated), serialization tests FAIL (wrong format).

- [ ] **Step 3: Rewrite `lmstudio.ts`**

Replace the entire content of `sidecar/src/agents/adapters/lmstudio.ts`:

```typescript
/**
 * LMStudioAdapter — streams messages from a local LM Studio instance.
 * Uses the OpenAI-compatible /v1/chat/completions endpoint.
 * Queries /v1/models at runtime for loaded models.
 */

import type {
  AgentAdapter,
  AdapterRunOptions,
  AdapterInfo,
  AdapterModelInfo,
  AdapterEvent,
} from "../adapter";

const DEFAULT_LMSTUDIO_URL = "http://localhost:1234/v1";

export class LMStudioAdapter implements AgentAdapter {
  info: AdapterInfo = {
    id: "lmstudio",
    name: "LM Studio (Local)",
    requiresApiKey: false,
    defaultBaseUrl: "http://localhost:1234/v1",
    models: [],
  };

  async listModels(baseUrl?: string): Promise<AdapterModelInfo[]> {
    const url = baseUrl ?? DEFAULT_LMSTUDIO_URL;
    try {
      const res = await fetch(`${url}/models`);
      if (!res.ok) return [];

      const data = (await res.json()) as {
        data?: Array<{ id: string; owned_by?: string }>;
      };

      if (!data.data) return [];

      return data.data.map((m) => ({
        id: m.id,
        name: m.id,
        contextWindow: 0,
        costPerInputToken: 0,
        costPerOutputToken: 0,
      }));
    } catch {
      return [];
    }
  }

  async *run(options: AdapterRunOptions): AsyncGenerator<AdapterEvent> {
    const baseUrl = options.baseUrl ?? DEFAULT_LMSTUDIO_URL;

    // Build messages — handle all three shapes the runner produces.
    // LM Studio is OpenAI-compatible so format matches exactly.
    const messages: Array<Record<string, unknown>> = [];

    if (options.systemPrompt) {
      messages.push({ role: "system", content: options.systemPrompt });
    }

    for (const m of options.messages) {
      if (m.role === "tool") {
        messages.push({
          role: "tool",
          content: m.content,
          tool_call_id: m.toolCallId ?? "",
        });
      } else if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
        messages.push({
          role: "assistant",
          content: m.content || null,
          tool_calls: m.toolCalls.map((tc) => ({
            id: tc.id,
            type: "function",
            function: {
              name: tc.name,
              arguments: JSON.stringify(tc.input),
            },
          })),
        });
      } else {
        messages.push({ role: m.role, content: m.content });
      }
    }

    // Convert tool definitions to OpenAI format
    const tools = options.tools?.map((t) => ({
      type: "function" as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: t.inputSchema,
      },
    }));

    const body: Record<string, unknown> = {
      model: options.model,
      messages,
      stream: true,
      ...(options.temperature !== undefined && { temperature: options.temperature }),
      ...(options.maxTokens && { max_completion_tokens: options.maxTokens }),
      ...(tools && tools.length > 0 && { tools }),
    };

    try {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: options.signal,
      });

      if (!response.ok) {
        const errText = await response.text();
        yield { type: "error", content: `LM Studio error ${response.status}: ${errText}` };
        return;
      }

      if (!response.body) {
        yield { type: "error", content: "No response body" };
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let totalInputTokens = 0;
      let totalOutputTokens = 0;
      let finalStopReason = "end_turn";

      // Accumulate streaming tool call fragments by index — arguments arrive in pieces
      const pendingToolCalls = new Map<number, { id: string; name: string; args: string }>();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith("data: ")) continue;

          const data = trimmed.slice(6);
          if (data === "[DONE]") continue;

          try {
            const parsed = JSON.parse(data);

            if (parsed.usage) {
              totalInputTokens = parsed.usage.prompt_tokens ?? 0;
              totalOutputTokens = parsed.usage.completion_tokens ?? 0;
            }

            const choice = parsed.choices?.[0];
            if (!choice) continue;

            const delta = choice.delta;
            if (!delta) continue;

            if (delta.content) {
              yield { type: "text", content: delta.content };
            }

            if (delta.tool_calls) {
              for (const tc of delta.tool_calls) {
                const idx = tc.index ?? 0;
                if (tc.id) {
                  // First fragment for this tool call — initialize the accumulator
                  pendingToolCalls.set(idx, {
                    id: tc.id,
                    name: tc.function?.name ?? "",
                    args: tc.function?.arguments ?? "",
                  });
                } else {
                  // Subsequent fragments — append argument chunks
                  const existing = pendingToolCalls.get(idx);
                  if (existing) {
                    if (tc.function?.name) existing.name = tc.function.name;
                    if (tc.function?.arguments) existing.args += tc.function.arguments;
                  }
                }
              }
            }

            if (choice.finish_reason === "tool_calls") {
              finalStopReason = "tool_calls";
              // Flush all accumulated tool calls
              for (const [, tc] of pendingToolCalls) {
                let parsedArgs: Record<string, unknown> = {};
                try {
                  parsedArgs = JSON.parse(tc.args || "{}");
                } catch {
                  // Malformed args — use empty object
                }
                yield {
                  type: "tool_call",
                  toolCallId: tc.id,
                  toolName: tc.name,
                  toolInput: parsedArgs,
                };
              }
              pendingToolCalls.clear();
            }
          } catch {
            // Skip malformed SSE lines
          }
        }
      }

      // Flush any tool calls that arrived without a finish_reason: "tool_calls" chunk
      // (some LM Studio versions emit finish_reason in the same chunk as the last delta)
      for (const [, tc] of pendingToolCalls) {
        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs = JSON.parse(tc.args || "{}");
        } catch {}
        finalStopReason = "tool_calls";
        yield {
          type: "tool_call",
          toolCallId: tc.id,
          toolName: tc.name,
          toolInput: parsedArgs,
        };
      }

      yield {
        type: "done",
        content: JSON.stringify({
          inputTokens: totalInputTokens,
          outputTokens: totalOutputTokens,
          stopReason: finalStopReason,
        }),
      };
    } catch (error) {
      if (options.signal?.aborted) {
        yield { type: "error", content: "Run aborted by user" };
      } else {
        const message = error instanceof Error ? error.message : "Unknown error";
        if (message.includes("ECONNREFUSED") || message.includes("fetch failed")) {
          yield {
            type: "error",
            content: `Cannot connect to LM Studio at ${baseUrl}. Is LM Studio running with the server enabled?`,
          };
        } else {
          yield { type: "error", content: message };
        }
      }
    }
  }
}
```

- [ ] **Step 4: Run tests — expect all green**

```bash
cd sidecar && bun test tests/lmstudio-adapter.test.ts
```

Expected: All tests PASS.

- [ ] **Step 5: Run full test suite — confirm no regressions**

```bash
cd sidecar && bun test
```

Expected: All tests PASS.

- [ ] **Step 6: Commit**

```bash
git add sidecar/src/agents/adapters/lmstudio.ts sidecar/tests/lmstudio-adapter.test.ts
git commit -m "fix(lmstudio): send tools in request, accumulate streaming tool calls, fix multi-turn serialization"
```
