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

// Bun's HTTP client times out idle stream reads after ~5 minutes.
// Local models with large prompts can take much longer to process before
// the first token arrives, so we transparently retry on timeout.
const MAX_PROMPT_RETRIES = 6;

/** Ensure the base URL ends with /v1 (LM Studio's OpenAI-compatible path). */
function normalizeBaseUrl(url: string): string {
  const trimmed = url.replace(/\/+$/, "");
  if (trimmed.endsWith("/v1")) return trimmed;
  return `${trimmed}/v1`;
}

function dbg(...args: unknown[]): void {
  console.error("[lmstudio]", ...args);
}

function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const msg = error.message.toLowerCase();
  return msg.includes("timed out") || msg.includes("timeout");
}

export class LMStudioAdapter implements AgentAdapter {
  info: AdapterInfo = {
    id: "lmstudio",
    name: "LM Studio (Local)",
    requiresApiKey: false,
    defaultBaseUrl: "http://localhost:1234/v1",
    models: [],
  };

  /** Query LM Studio /v1/models for loaded models. */
  async listModels(baseUrl?: string): Promise<AdapterModelInfo[]> {
    const url = baseUrl ? normalizeBaseUrl(baseUrl) : DEFAULT_LMSTUDIO_URL;
    try {
      const res = await fetch(`${url}/models`, {
        signal: AbortSignal.timeout(5000),
      });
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
    const baseUrl = options.baseUrl ? normalizeBaseUrl(options.baseUrl) : DEFAULT_LMSTUDIO_URL;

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

    const bodyJson = JSON.stringify(body);
    const overallStart = Date.now();

    for (let attempt = 0; attempt <= MAX_PROMPT_RETRIES; attempt++) {
      if (options.signal?.aborted) {
        yield { type: "error", content: "Run aborted by user" };
        return;
      }

      const fetchStart = Date.now();
      let chunkCount = 0;

      try {
        if (attempt > 0) {
          dbg(`retry #${attempt} — prompt still processing (total wait ${Date.now() - overallStart}ms)`);
        }
        dbg(`fetch POST ${baseUrl}/chat/completions (model=${options.model}, msgs=${messages.length})`);

        const response = await fetch(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: bodyJson,
          signal: options.signal,
        });

        dbg(`response received: ${response.status} after ${Date.now() - fetchStart}ms`);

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
        let lastChunkAt = Date.now();

        // Accumulate streaming tool call fragments by index — arguments arrive in pieces
        const pendingToolCalls = new Map<number, { id: string; name: string; args: string }>();

        while (true) {
          const readStart = Date.now();
          const { done, value } = await reader.read();
          const readMs = Date.now() - readStart;

          if (done) {
            dbg(`stream done after ${chunkCount} chunks, total ${Date.now() - overallStart}ms`);
            break;
          }

          chunkCount++;
          const gap = readStart - lastChunkAt;
          lastChunkAt = Date.now();

          // Log first chunk and any long gaps (>5s) between chunks
          if (chunkCount === 1) {
            dbg(`first chunk after ${readMs}ms wait (${value.byteLength} bytes)`);
          } else if (gap > 5000) {
            dbg(`chunk #${chunkCount} after ${gap}ms gap (${value.byteLength} bytes, read took ${readMs}ms)`);
          }

          buffer += decoder.decode(value, { stream: true });

          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || !trimmed.startsWith("data: ")) continue;

            const data = trimmed.slice(6);
            if (data === "[DONE]") continue;
            // Note: pending tool calls are flushed via the post-loop fallback below,
            // not here. The finish_reason: "tool_calls" path handles the normal case;
            // the fallback handles servers that emit finish_reason in the same chunk as [DONE].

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

              // Thinking models (Qwen 3.5, etc.) put reasoning in
              // delta.reasoning_content. Emit it so the runner can
              // wrap it in <think> tags for the frontend.
              if (delta.reasoning_content) {
                yield { type: "text", content: delta.reasoning_content, reasoning: true };
              }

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

        // Flush remaining buffer — LM Studio may close without a trailing newline,
        // leaving the final SSE line (content or [DONE]) unprocessed.
        if (buffer.trim()) {
          const trimmed = buffer.trim();
          if (trimmed.startsWith("data: ")) {
            const data = trimmed.slice(6);
            if (data !== "[DONE]") {
              try {
                const parsed = JSON.parse(data);
                if (parsed.usage) {
                  totalInputTokens = parsed.usage.prompt_tokens ?? 0;
                  totalOutputTokens = parsed.usage.completion_tokens ?? 0;
                }
                const choice = parsed.choices?.[0];
                if (choice) {
                  if (choice.delta?.reasoning_content) {
                    yield { type: "text", content: choice.delta.reasoning_content, reasoning: true };
                  }
                  if (choice.delta?.content) {
                    yield { type: "text", content: choice.delta.content };
                  }
                  if (choice.delta?.tool_calls) {
                    for (const tc of choice.delta.tool_calls) {
                      const idx = tc.index ?? 0;
                      if (tc.id) {
                        pendingToolCalls.set(idx, {
                          id: tc.id,
                          name: tc.function?.name ?? "",
                          args: tc.function?.arguments ?? "",
                        });
                      } else {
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
                    for (const [, tc] of pendingToolCalls) {
                      let parsedArgs: Record<string, unknown> = {};
                      try { parsedArgs = JSON.parse(tc.args || "{}"); } catch {}
                      yield {
                        type: "tool_call",
                        toolCallId: tc.id,
                        toolName: tc.name,
                        toolInput: parsedArgs,
                      };
                    }
                    pendingToolCalls.clear();
                  }
                }
              } catch {
                // Malformed final chunk — ignore
              }
            }
          }
          buffer = "";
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
        pendingToolCalls.clear();

        yield {
          type: "done",
          content: JSON.stringify({
            inputTokens: totalInputTokens,
            outputTokens: totalOutputTokens,
            stopReason: finalStopReason,
          }),
        };

        // Success — exit retry loop
        return;
      } catch (error) {
        const elapsed = Date.now() - fetchStart;

        if (options.signal?.aborted) {
          dbg(`aborted after ${elapsed}ms (signal.reason=${options.signal.reason})`);
          yield { type: "error", content: "Run aborted by user" };
          return;
        }

        // Retry on timeout only if we never received any streaming data —
        // LM Studio is still crunching the prompt, so reconnecting is safe.
        if (isTimeoutError(error) && chunkCount === 0 && attempt < MAX_PROMPT_RETRIES) {
          dbg(`timeout after ${elapsed}ms with 0 chunks — will retry (attempt ${attempt + 1}/${MAX_PROMPT_RETRIES})`);
          continue;
        }

        const message = error instanceof Error ? error.message : "Unknown error";
        dbg(`error after ${elapsed}ms: ${message}`);
        if (error instanceof Error && error.stack) {
          dbg(`stack: ${error.stack}`);
        }
        if (message.includes("ECONNREFUSED") || message.includes("fetch failed")) {
          yield {
            type: "error",
            content: `Cannot connect to LM Studio at ${baseUrl}. Is LM Studio running with the server enabled?`,
          };
        } else {
          yield { type: "error", content: message };
        }
        return;
      }
    }

    // Exhausted all retries
    const totalWait = Date.now() - overallStart;
    dbg(`exhausted ${MAX_PROMPT_RETRIES} retries after ${totalWait}ms total`);
    yield {
      type: "error",
      content: `LM Studio prompt processing timed out after ${Math.round(totalWait / 1000 / 60)} minutes. The prompt may be too large for this model.`,
    };
  }
}
