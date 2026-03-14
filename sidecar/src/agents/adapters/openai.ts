/**
 * OpenAIAdapter — streams messages from OpenAI-compatible APIs.
 * Works with OpenAI, Azure OpenAI, and any OpenAI-compatible endpoint.
 * Queries /v1/models at runtime for available model list.
 */

import type {
  AgentAdapter,
  AdapterRunOptions,
  AdapterInfo,
  AdapterModelInfo,
  AdapterEvent,
} from "../adapter";

export class OpenAIAdapter implements AgentAdapter {
  info: AdapterInfo = {
    id: "openai",
    name: "OpenAI",
    requiresApiKey: true,
    defaultBaseUrl: "https://api.openai.com/v1",
    models: [],
  };

  /** Well-known OpenAI models shown when no API key is available. */
  private static FALLBACK_MODELS: AdapterModelInfo[] = [
    { id: "gpt-4o", name: "GPT-4o", contextWindow: 128000, costPerInputToken: 0.0000025, costPerOutputToken: 0.00001 },
    { id: "gpt-4o-mini", name: "GPT-4o Mini", contextWindow: 128000, costPerInputToken: 0.00000015, costPerOutputToken: 0.0000006 },
    { id: "o3-mini", name: "o3-mini", contextWindow: 200000, costPerInputToken: 0.0000011, costPerOutputToken: 0.0000044 },
    { id: "gpt-4-turbo", name: "GPT-4 Turbo", contextWindow: 128000, costPerInputToken: 0.00001, costPerOutputToken: 0.00003 },
  ];

  /** Query /v1/models for available models. Falls back to well-known list. */
  async listModels(baseUrl?: string, apiKey?: string): Promise<AdapterModelInfo[]> {
    const url = baseUrl ?? "https://api.openai.com/v1";
    if (!apiKey) return OpenAIAdapter.FALLBACK_MODELS;

    try {
      const res = await fetch(`${url}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) return OpenAIAdapter.FALLBACK_MODELS;

      const data = (await res.json()) as {
        data?: Array<{ id: string; owned_by?: string }>;
      };

      if (!data.data) return OpenAIAdapter.FALLBACK_MODELS;

      // Filter to chat-capable models, sort by id
      const chatModels = data.data
        .filter((m) =>
          m.id.startsWith("gpt-") ||
          m.id.startsWith("o1") ||
          m.id.startsWith("o3") ||
          m.id.startsWith("chatgpt-")
        )
        .sort((a, b) => a.id.localeCompare(b.id));

      return chatModels.length > 0 ? chatModels.map((m) => ({
        id: m.id,
        name: m.id,
        contextWindow: 0,
        costPerInputToken: 0,
        costPerOutputToken: 0,
      })) : OpenAIAdapter.FALLBACK_MODELS;
    } catch {
      return OpenAIAdapter.FALLBACK_MODELS;
    }
  }

  async *run(options: AdapterRunOptions): AsyncGenerator<AdapterEvent> {
    const baseUrl = options.baseUrl ?? "https://api.openai.com/v1";

    // Build messages, handling tool role for multi-turn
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
      ...(options.temperature !== undefined && {
        temperature: options.temperature,
      }),
      ...(options.maxTokens && { max_completion_tokens: options.maxTokens }),
      ...(tools && tools.length > 0 && { tools }),
    };

    try {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${options.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: options.signal,
      });

      if (!response.ok) {
        const errText = await response.text();
        yield { type: "error", content: `OpenAI API error ${response.status}: ${errText}` };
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

      // Track streaming tool calls by index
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
          if (data === "[DONE]") {
            // Flush any remaining pending tool calls
            for (const [idx, tc] of pendingToolCalls) {
              let parsedArgs: Record<string, unknown> = {};
              try {
                parsedArgs = JSON.parse(tc.args || "{}");
              } catch {
                // Use empty object if parse fails
              }
              yield {
                type: "tool_call",
                toolCallId: tc.id,
                toolName: tc.name,
                toolInput: parsedArgs,
              };
              pendingToolCalls.delete(idx);
            }
            continue;
          }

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
                  // New tool call starting
                  pendingToolCalls.set(idx, {
                    id: tc.id,
                    name: tc.function?.name ?? "",
                    args: tc.function?.arguments ?? "",
                  });
                } else {
                  // Continuation of existing tool call (streaming arguments)
                  const existing = pendingToolCalls.get(idx);
                  if (existing) {
                    if (tc.function?.name) existing.name = tc.function.name;
                    if (tc.function?.arguments) existing.args += tc.function.arguments;
                  }
                }
              }
            }

            // If finish_reason is "tool_calls", flush pending
            if (choice.finish_reason === "tool_calls") {
              for (const [idx, tc] of pendingToolCalls) {
                let parsedArgs: Record<string, unknown> = {};
                try {
                  parsedArgs = JSON.parse(tc.args || "{}");
                } catch {
                  // Use empty object if parse fails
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

      yield {
        type: "done",
        content: JSON.stringify({
          inputTokens: totalInputTokens,
          outputTokens: totalOutputTokens,
          stopReason: "end_turn",
        }),
      };
    } catch (error) {
      if (options.signal?.aborted) {
        yield { type: "error", content: "Run aborted by user" };
      } else {
        const message =
          error instanceof Error ? error.message : "Unknown error";
        yield { type: "error", content: message };
      }
    }
  }
}
