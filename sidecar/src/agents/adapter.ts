/**
 * AgentAdapter — the interface every provider adapter must implement.
 *
 * An adapter translates between our unified run model and a provider's
 * specific API. It yields a stream of AdapterEvents that the runner
 * and guardian consume.
 */

import type { AdapterEvent } from "../guardian/monitor";
import type { AdapterInfo, AdapterModelInfo } from "../../../shared/types/models";

// Re-export shared types + AdapterEvent so consumers only need to import from adapter
export type { AdapterEvent } from "../guardian/monitor";
export type { AdapterInfo, AdapterModelInfo } from "../../../shared/types/models";

// ── Tool types ──────────────────────────────────────────────────────

export interface ToolDefinitionForAdapter {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface AdapterToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

// ── Adapter interface ────────────────────────────────────────────────

export interface AdapterMessage {
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  /** For role=tool: the tool_call_id this result corresponds to. */
  toolCallId?: string;
  /** For role=assistant: tool calls the model wants to make. */
  toolCalls?: AdapterToolCall[];
}

export interface AdapterRunOptions {
  /** Provider-specific API key (optional for local providers). */
  apiKey?: string;
  /** Model identifier (e.g. "claude-sonnet-4-20250514"). */
  model: string;
  /** Conversation messages. */
  messages: AdapterMessage[];
  /** System prompt prepended to conversation. */
  systemPrompt?: string;
  /** Sampling temperature. */
  temperature?: number;
  /** Max tokens to generate. */
  maxTokens?: number;
  /** Optional base URL override (for proxies, local models). */
  baseUrl?: string;
  /** Abort signal for cancellation. */
  signal?: AbortSignal;
  /** Available tools the model can call. */
  tools?: ToolDefinitionForAdapter[];
}

export interface AgentAdapter {
  /** Adapter metadata. */
  info: AdapterInfo;

  /**
   * Execute a run and yield streaming events.
   * The caller is responsible for wrapping this with the guardian.
   */
  run(options: AdapterRunOptions): AsyncGenerator<AdapterEvent>;
}
