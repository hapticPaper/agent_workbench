/**
 * Adapter Registry — register and look up agent adapters by provider ID.
 */

import type { AgentAdapter, AdapterInfo } from "./adapter";
import { AnthropicAdapter } from "./adapters/anthropic";
import { ClaudeCliAdapter } from "./adapters/claudeCli";
import { OpenAIAdapter } from "./adapters/openai";
import { OllamaAdapter } from "./adapters/ollama";
import { SlackAdapter } from "./adapters/slack";
import { LMStudioAdapter } from "./adapters/lmstudio";

const adapters = new Map<string, AgentAdapter>();

export function registerAdapter(adapter: AgentAdapter): void {
  adapters.set(adapter.info.id, adapter);
}

export function getAdapter(id: string): AgentAdapter | undefined {
  return adapters.get(id);
}

export function listAdapters(): AdapterInfo[] {
  return Array.from(adapters.values()).map((a) => a.info);
}

/** Register all built-in adapters. */
export function registerBuiltinAdapters(): void {
  registerAdapter(new AnthropicAdapter());
  registerAdapter(new ClaudeCliAdapter());
  registerAdapter(new OpenAIAdapter());
  registerAdapter(new OllamaAdapter());
  registerAdapter(new LMStudioAdapter());
  registerAdapter(new SlackAdapter());
}
