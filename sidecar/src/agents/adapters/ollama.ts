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
                | Array<{ function?: { name: string; arguments: Record<string, unknown> } }>
                | undefined;

              if (toolCalls && toolCalls.length > 0) {
                hadToolCalls = true;
                for (const tc of toolCalls) {
                  if (!tc.function?.name) continue;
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

      // After the while loop ends, flush any remaining buffered content
      // Only non-empty if the stream closed without a trailing newline on the final chunk.
      // Processes the remaining partial line to avoid silently dropping the done:true token counts and tool calls.
      if (buffer.trim()) {
        try {
          const parsed = JSON.parse(buffer.trim());
          if (parsed.message?.content) {
            yield { type: "text", content: parsed.message.content };
          }
          if (parsed.done) {
            totalInputTokens = parsed.prompt_eval_count ?? 0;
            totalOutputTokens = parsed.eval_count ?? 0;
            const toolCalls = parsed.message?.tool_calls as
              | Array<{ function?: { name: string; arguments: Record<string, unknown> } }>
              | undefined;
            if (toolCalls && toolCalls.length > 0) {
              hadToolCalls = true;
              for (const tc of toolCalls) {
                if (!tc.function?.name) continue;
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
          // Skip malformed trailing data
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
