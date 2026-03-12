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

  /** Query LM Studio /v1/models for loaded models. */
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
      pendingToolCalls.clear();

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
