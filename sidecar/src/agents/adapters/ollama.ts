/**
 * OllamaAdapter — streams messages from a local Ollama instance.
 * Uses the Ollama REST API (OpenAI-compatible chat endpoint).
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

  /** Query Ollama /api/tags for installed models. */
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
      options: {
        ...(options.temperature !== undefined && {
          temperature: options.temperature,
        }),
        ...(options.maxTokens && { num_predict: options.maxTokens }),
      },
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
        yield {
          type: "error",
          content: `Ollama error ${response.status}: ${errText}`,
        };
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
          if (!trimmed) continue;

          try {
            const parsed = JSON.parse(trimmed);

            if (parsed.message?.content) {
              yield { type: "text", content: parsed.message.content };
            }

            if (parsed.done) {
              totalInputTokens = parsed.prompt_eval_count ?? 0;
              totalOutputTokens = parsed.eval_count ?? 0;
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
          stopReason: "end_turn",
        }),
      };
    } catch (error) {
      if (options.signal?.aborted) {
        yield { type: "error", content: "Run aborted by user" };
      } else {
        const message =
          error instanceof Error ? error.message : "Unknown error";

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
