/**
 * AnthropicAdapter — streams messages from the Anthropic API.
 * Queries /v1/models at runtime for available model list.
 */

import Anthropic from "@anthropic-ai/sdk";
import type {
  AgentAdapter,
  AdapterRunOptions,
  AdapterInfo,
  AdapterModelInfo,
  AdapterEvent,
} from "../adapter";

export class AnthropicAdapter implements AgentAdapter {
  info: AdapterInfo = {
    id: "anthropic",
    name: "Anthropic",
    requiresApiKey: true,
    defaultBaseUrl: "https://api.anthropic.com",
    models: [],
  };

  /** Query Anthropic /v1/models for available models. */
  async listModels(baseUrl?: string, apiKey?: string): Promise<AdapterModelInfo[]> {
    const url = baseUrl ?? "https://api.anthropic.com";
    // Without an API key we can't query — return empty
    if (!apiKey) return [];

    try {
      const res = await fetch(`${url}/v1/models`, {
        headers: {
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
      });
      if (!res.ok) return [];

      const data = (await res.json()) as {
        data?: Array<{ id: string; display_name?: string }>;
      };

      if (!data.data) return [];

      return data.data.map((m) => ({
        id: m.id,
        name: m.display_name ?? m.id,
        contextWindow: 0,
        costPerInputToken: 0,
        costPerOutputToken: 0,
      }));
    } catch {
      return [];
    }
  }

  async *run(options: AdapterRunOptions): AsyncGenerator<AdapterEvent> {
    const client = new Anthropic({
      apiKey: options.apiKey,
      ...(options.baseUrl && { baseURL: options.baseUrl }),
    });

    const messages: Anthropic.MessageParam[] = options.messages
      .filter((m) => m.role !== "system")
      .map((m) => ({
        role: m.role as "user" | "assistant",
        content: m.content,
      }));

    try {
      const stream = client.messages.stream({
        model: options.model,
        max_tokens: options.maxTokens ?? 4096,
        ...(options.temperature !== undefined && {
          temperature: options.temperature,
        }),
        ...(options.systemPrompt && { system: options.systemPrompt }),
        messages,
      });

      // Handle abort
      if (options.signal) {
        options.signal.addEventListener(
          "abort",
          () => {
            stream.abort();
          },
          { once: true },
        );
      }

      for await (const event of stream) {
        switch (event.type) {
          case "content_block_start": {
            const block = event.content_block;
            if (block.type === "tool_use") {
              yield {
                type: "tool_call",
                toolName: block.name,
                toolInput: {},
              };
            }
            break;
          }

          case "content_block_delta": {
            const delta = event.delta;
            if (delta.type === "text_delta") {
              yield { type: "text", content: delta.text };
            }
            break;
          }

          case "message_start":
          case "message_delta":
            break;
        }
      }

      const finalMessage = await stream.finalMessage();

      yield {
        type: "done",
        content: JSON.stringify({
          inputTokens: finalMessage.usage.input_tokens,
          outputTokens: finalMessage.usage.output_tokens,
          stopReason: finalMessage.stop_reason,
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
