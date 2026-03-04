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

  /** Query /v1/models for available models. */
  async listModels(baseUrl?: string, apiKey?: string): Promise<AdapterModelInfo[]> {
    const url = baseUrl ?? "https://api.openai.com/v1";
    if (!apiKey) return [];

    try {
      const res = await fetch(`${url}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) return [];

      const data = (await res.json()) as {
        data?: Array<{ id: string; owned_by?: string }>;
      };

      if (!data.data) return [];

      // Filter to chat-capable models, sort by id
      const chatModels = data.data
        .filter((m) =>
          m.id.startsWith("gpt-") ||
          m.id.startsWith("o1") ||
          m.id.startsWith("o3") ||
          m.id.startsWith("chatgpt-")
        )
        .sort((a, b) => a.id.localeCompare(b.id));

      return chatModels.map((m) => ({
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
    const baseUrl = options.baseUrl ?? "https://api.openai.com/v1";

    const messages: Array<{ role: string; content: string }> = [];

    if (options.systemPrompt) {
      messages.push({ role: "system", content: options.systemPrompt });
    }

    for (const m of options.messages) {
      messages.push({ role: m.role, content: m.content });
    }

    const body = {
      model: options.model,
      messages,
      stream: true,
      ...(options.temperature !== undefined && {
        temperature: options.temperature,
      }),
      ...(options.maxTokens && { max_completion_tokens: options.maxTokens }),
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

            const delta = parsed.choices?.[0]?.delta;
            if (!delta) continue;

            if (delta.content) {
              yield { type: "text", content: delta.content };
            }

            if (delta.tool_calls) {
              for (const tc of delta.tool_calls) {
                if (tc.function?.name) {
                  yield {
                    type: "tool_call",
                    toolName: tc.function.name,
                    toolInput: tc.function.arguments
                      ? JSON.parse(tc.function.arguments)
                      : {},
                  };
                }
              }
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
