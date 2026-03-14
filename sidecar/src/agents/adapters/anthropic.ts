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
  ToolDefinitionForAdapter,
} from "../adapter";

export class AnthropicAdapter implements AgentAdapter {
  info: AdapterInfo = {
    id: "anthropic",
    name: "Anthropic",
    requiresApiKey: true,
    defaultBaseUrl: "https://api.anthropic.com",
    models: [],
  };

  /** Well-known Anthropic models shown when no API key is available. */
  private static FALLBACK_MODELS: AdapterModelInfo[] = [
    { id: "claude-opus-4-20250514", name: "Claude Opus 4", contextWindow: 200000, costPerInputToken: 0.000015, costPerOutputToken: 0.000075 },
    { id: "claude-sonnet-4-20250514", name: "Claude Sonnet 4", contextWindow: 200000, costPerInputToken: 0.000003, costPerOutputToken: 0.000015 },
    { id: "claude-haiku-4-20250506", name: "Claude Haiku 4", contextWindow: 200000, costPerInputToken: 0.0000008, costPerOutputToken: 0.000004 },
    { id: "claude-3-5-sonnet-20241022", name: "Claude 3.5 Sonnet", contextWindow: 200000, costPerInputToken: 0.000003, costPerOutputToken: 0.000015 },
  ];

  /** Query Anthropic /v1/models for available models. Falls back to well-known list. */
  async listModels(baseUrl?: string, apiKey?: string): Promise<AdapterModelInfo[]> {
    const url = baseUrl ?? "https://api.anthropic.com";
    if (!apiKey) return AnthropicAdapter.FALLBACK_MODELS;

    try {
      const res = await fetch(`${url}/v1/models`, {
        headers: {
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
      });
      if (!res.ok) return AnthropicAdapter.FALLBACK_MODELS;

      const data = (await res.json()) as {
        data?: Array<{ id: string; display_name?: string }>;
      };

      if (!data.data || data.data.length === 0) return AnthropicAdapter.FALLBACK_MODELS;

      return data.data.map((m) => ({
        id: m.id,
        name: m.display_name ?? m.id,
        contextWindow: 0,
        costPerInputToken: 0,
        costPerOutputToken: 0,
      }));
    } catch {
      return AnthropicAdapter.FALLBACK_MODELS;
    }
  }

  async *run(options: AdapterRunOptions): AsyncGenerator<AdapterEvent> {
    const client = new Anthropic({
      apiKey: options.apiKey,
      ...(options.baseUrl && { baseURL: options.baseUrl }),
    });

    // Build messages, handling tool role for multi-turn
    const messages: Anthropic.MessageParam[] = [];
    for (const m of options.messages) {
      if (m.role === "system") continue;
      if (m.role === "tool") {
        // Tool result — Anthropic expects this as a user message with tool_result content block
        messages.push({
          role: "user",
          content: [{
            type: "tool_result",
            tool_use_id: m.toolCallId ?? "",
            content: m.content,
          }],
        });
      } else if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
        // Assistant message with tool calls
        const content: Anthropic.ContentBlockParam[] = [];
        if (m.content) {
          content.push({ type: "text", text: m.content });
        }
        for (const tc of m.toolCalls) {
          content.push({
            type: "tool_use",
            id: tc.id,
            name: tc.name,
            input: tc.input,
          });
        }
        messages.push({ role: "assistant", content });
      } else {
        messages.push({
          role: m.role as "user" | "assistant",
          content: m.content,
        });
      }
    }

    // Convert tool definitions to Anthropic format
    const tools: Anthropic.Tool[] | undefined = options.tools?.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.inputSchema as Anthropic.Tool.InputSchema,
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
        ...(tools && tools.length > 0 && { tools }),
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

      // Track active tool_use blocks to accumulate input_json_delta
      const activeToolBlocks = new Map<number, { id: string; name: string; inputJson: string }>();

      for await (const event of stream) {
        switch (event.type) {
          case "content_block_start": {
            const block = event.content_block;
            if (block.type === "tool_use") {
              activeToolBlocks.set(event.index, {
                id: block.id,
                name: block.name,
                inputJson: "",
              });
            }
            break;
          }

          case "content_block_delta": {
            const delta = event.delta;
            if (delta.type === "text_delta") {
              yield { type: "text", content: delta.text };
            } else if (delta.type === "input_json_delta") {
              const toolBlock = activeToolBlocks.get(event.index);
              if (toolBlock) {
                toolBlock.inputJson += delta.partial_json;
              }
            }
            break;
          }

          case "content_block_stop": {
            const toolBlock = activeToolBlocks.get(event.index);
            if (toolBlock) {
              let parsedInput: Record<string, unknown> = {};
              try {
                parsedInput = JSON.parse(toolBlock.inputJson || "{}");
              } catch {
                // If JSON parsing fails, use empty object
              }
              yield {
                type: "tool_call",
                toolCallId: toolBlock.id,
                toolName: toolBlock.name,
                toolInput: parsedInput,
              };
              activeToolBlocks.delete(event.index);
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
