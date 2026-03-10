# Local Model Tool Calling — Design Spec

**Date:** 2026-03-10
**Status:** Approved

## Problem

MCP tools are visible in the UI and logs (9 tools available) but local models via Ollama and LM Studio never actually use them. Three root causes:

1. **Tools never sent to the API** — both adapters silently drop `options.tools` from the request body
2. **Runner loop always exits after turn 1** — the continuation guard requires `stopReason === "tool_calls"`, but both local adapters always return `"end_turn"`, so the loop breaks even when tool calls were emitted
3. **Multi-turn message history broken** — neither adapter serializes assistant-with-tool-calls or tool-result messages correctly, so any hypothetical second turn would receive a malformed conversation history

## Scope

Fix native tool calling for Ollama and LM Studio. No ReAct / text-based fallback needed — users are expected to load tool-capable models (qwen2.5, llama3.2, etc.). If a model doesn't support tools, it will say so.

## Design

### `runner.ts`

Remove `stopReason` from the continuation guard. Tool call presence is the authoritative signal to continue — not a provider-specific finish reason string.

```ts
// Before
if (pendingToolCalls.length === 0 || !isToolStop || hadError) break;

// After
if (pendingToolCalls.length === 0 || hadError) break;
```

### `adapters/ollama.ts`

**Message serialization** — handle all three message shapes the runner produces:
- `role: "assistant"` with `toolCalls` → serialize as `{role: "assistant", content: "", tool_calls: [{function: {name, arguments: {}}}]}`
- `role: "tool"` → serialize as `{role: "tool", content: "..."}` (Ollama does not use `tool_call_id`)
- All other messages unchanged

**Request body** — add `tools` field in standard format:
```json
{"type": "function", "function": {"name": "...", "description": "...", "parameters": {...}}}
```

**Response parsing** — Ollama does not stream tool calls in deltas. They appear only in the final chunk when `done: true` as `message.tool_calls`. Parse them there, generate a `crypto.randomUUID()` ID for each (Ollama provides no IDs), yield `tool_call` events.

**`done` event** — set `stopReason: "tool_calls"` when tool calls were present.

### `adapters/lmstudio.ts`

LM Studio is fully OpenAI-compatible. The fixes mirror `openai.ts` exactly:

**Message serialization** — copy the message-building loop from `openai.ts` which already handles all three shapes (plain, assistant-with-tool-calls, tool-result with `tool_call_id`).

**Request body** — add `tools` field (identical to OpenAI format).

**Streaming accumulation** — replace the broken single-chunk parser with the `pendingToolCalls` map accumulator from `openai.ts`. Arguments arrive fragmented across many SSE events; they must be concatenated before parsing as JSON.

**`done` event** — already reads `finish_reason` from the stream; just ensure `stopReason: "tool_calls"` is set when `finish_reason === "tool_calls"`.

## Files Changed

| File | Change |
|------|--------|
| `sidecar/src/agents/runner.ts` | Remove `!isToolStop` from break condition |
| `sidecar/src/agents/adapters/ollama.ts` | Tools in body, parse tool_calls on final chunk, fix message serialization |
| `sidecar/src/agents/adapters/lmstudio.ts` | Tools in body, streaming accumulator, fix message serialization |

## Non-Goals

- ReAct / text-based tool loop fallback
- Capability detection or model validation
- Changes to the MCP client or built-in tools
