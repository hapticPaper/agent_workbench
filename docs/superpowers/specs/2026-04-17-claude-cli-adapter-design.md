# Claude CLI Adapter — Design Spec

**Date:** 2026-04-17
**Status:** Approved

## Problem

Workbench runs against Anthropic's Claude models cost API tokens. Users with a Claude Max subscription pay for that subscription anyway, and the `claude` CLI uses the subscription instead of API tokens. `career-ops/batch/batch-runner.sh` already takes advantage of this by shelling out to `claude -p`. The workbench should expose the same option as a provider in the run config dropdown so users can pick "Claude CLI" when they want to spend subscription quota instead of API budget.

## Scope

Add a `ClaudeCliAdapter` that spawns `claude -p --output-format stream-json --verbose` and translates its NDJSON event stream into the workbench's existing `AdapterEvent` types. Skills pass through via `--append-system-prompt-file`. The CLI uses its own tools, MCP servers, and `~/.claude/settings.json` permission allowlists — the workbench does not control them.

## Non-Goals

- Live permission escalation through the workbench UI. The CLI version we target has no `--permission-prompt-tool` mechanism, so denials are reported after-the-fact only.
- Forwarding workbench-configured MCP servers to the CLI.
- Honoring `temperature` / `maxTokens` (`claude -p` does not expose them).
- Storing API keys (the CLI handles its own auth).

## Design

### `adapters/claudeCli.ts` (new)

Implements `AgentAdapter`. Adapter info:

```ts
info = {
  id: "claude-cli",
  name: "Claude CLI (Max subscription)",
  requiresApiKey: false,
  defaultBaseUrl: undefined,
  models: [],
};
```

**`listModels()`** runs `which claude` (Bun `$` or `spawn`). On miss, returns one sentinel entry `{ id: "__not_installed__", name: "Claude CLI not found — install from claude.com/code" }` so the dropdown shows why the provider is unusable. On hit, returns the alias list the CLI accepts: `default`, `sonnet`, `opus`, `haiku`. The CLI resolves these to current concrete model IDs internally; we never hardcode versioned IDs.

**`run(options)`** spawns:

```
claude -p \
  --output-format stream-json \
  --verbose \
  --permission-mode default \
  [--model <alias>            if model !== "default"] \
  [--append-system-prompt-file <tmpfile>   if systemPrompt set] \
  "<user prompt>"
```

The system prompt (base + skills + workspace context — all built upstream in `runner.ts`) is written to a tmpfile and passed via `--append-system-prompt-file`. Tmpfile is deleted in a `finally` block when the generator exits.

`options.tools`, `options.apiKey`, `options.baseUrl`, `options.temperature`, `options.maxTokens` are all ignored.

`options.signal` triggers `child.kill("SIGTERM")` on abort.

**Stdout parsing.** Buffered line splitter — chunks don't respect newlines. For each complete line, `JSON.parse` and dispatch on `event.type` / `event.subtype`.

**Event translation:**

| CLI event | Yielded `AdapterEvent` |
|-----------|------------------------|
| `system/init`, `system/hook_*`, `rate_limit_event` | none (logged to stderr only) |
| `assistant.message.content[*].type === "text"` | `{type:"text", content: text}` |
| `assistant.message.content[*].type === "thinking"` | `{type:"text", content: thinking, reasoning: true}` |
| `assistant.message.content[*].type === "tool_use"` | `{type:"tool_call_observed", toolCallId: id, toolName: name, toolInput: input}` |
| `user.message.content[*].type === "tool_result"` | `{type:"tool_result", content: stringified, toolCallId: tool_use_id}` |
| `result` (terminal) | `{type:"done", content: JSON.stringify({inputTokens, outputTokens, costUsd, permissionDenials})}` |

**Subprocess failure.** If the child exits non-zero with no `result` event, yield `{type:"error", content: stderr.slice(0, 500)}`.

### `agents/adapter.ts`

Add `"tool_call_observed"` to the `AdapterEvent` discriminated union (in `guardian/monitor.ts` where `AdapterEvent` is defined). Same shape as `tool_call`. Signals "the adapter already executed this — display only, do not re-execute."

### `agents/runner.ts`

Three small changes:

1. In the `for await (const event of guardedStream)` loop, add a case for `"tool_call_observed"`: do nothing (does not push to `pendingToolCalls`, so the runner won't try to execute it via MCP). `handleEvent` still records it to `run.trace`.
2. In `handleEvent`'s `"tool_call_observed"` case, push a `TraceEvent` of type `"tool_call"` to `run.trace` and emit `run:trace_event` — same as the `"tool_call"` case but skip the guardian-flag bookkeeping.
3. In `handleEvent`'s `"done"` case, if the parsed stats include `costUsd`, set `run.metrics.estimatedCostUsd = stats.costUsd` directly instead of computing from tokens. If `permissionDenials` is non-empty, push one `TraceEvent` per denial of type `"error"` with `name: "permission_denied"` and `output: <denial-detail>`.

### `agents/registry.ts`

```ts
import { ClaudeCliAdapter } from "./adapters/claudeCli";
// inside registerBuiltinAdapters():
registerAdapter(new ClaudeCliAdapter());
```

### `routes/RunConfigPage.tsx`

Three small UI consequences (no structural changes):

1. **Hide the base URL row** when `currentAdapter?.defaultBaseUrl === undefined` — the row currently always renders. New conditional.
2. **MCP-ignored notice** — when `providerId === "claude-cli"`, render an info note: "MCP servers configured here are ignored. The Claude CLI uses its own MCP servers from `~/.claude/settings.json`."
3. **Block start when CLI missing** — when the only model returned is `__not_installed__`, disable the "Start Run" button and show the install link inline.

### `routes/ExecutionPage.tsx`

No changes required. Tool entries from the CLI render the same as any other adapter's tool entries.

## Files Changed

| File | Change |
|------|--------|
| `sidecar/src/agents/adapters/claudeCli.ts` | New adapter |
| `sidecar/src/agents/adapters/claudeCli.test.ts` | New tests |
| `sidecar/src/guardian/monitor.ts` | Add `"tool_call_observed"` to `AdapterEvent` union |
| `sidecar/src/agents/runner.ts` | Handle `"tool_call_observed"`; cost-from-stats override; permission-denial trace entries |
| `sidecar/src/agents/registry.ts` | Register `ClaudeCliAdapter` |
| `src/routes/RunConfigPage.tsx` | Hide base URL row when adapter has no default; MCP-ignored notice; install-required block |

## Tests

**Unit (`claudeCli.test.ts`):**
1. NDJSON parser handles split lines across chunk boundaries.
2. Event translation: canned CLI events → expected `AdapterEvent` sequence (fixture from a real captured stream-json run).
3. Abort: `controller.abort()` → SIGTERM sent, generator yields `error`.
4. Missing CLI: mocked `which claude` failure → `listModels()` returns `__not_installed__` sentinel.
5. Subprocess non-zero exit with no result event → yields `error` with stderr preview.

**Integration (opt-in, `CLAUDE_CLI_E2E=1`):** Real `claude -p "Say hello"`, asserts text and `done` event with `costUsd > 0`.

**Manual smoke:**
1. Hello-world prompt — text streams, run completes, cost > 0.
2. With a skill selected — verify skill content reaches the CLI (via stderr log of resolved system prompt).
3. Prompt that triggers `Bash` — tool_use renders in trace as observed.
4. Prompt that needs a denied tool — denial appears in trace.
5. Mid-run abort — child process killed, run status `aborted`.
6. UI: API key hidden, base URL row hidden, MCP-ignored notice shown, model dropdown shows aliases.

**Verification before completion:**
- `bun typecheck` in `sidecar/`.
- `bun test` in `sidecar/`.
- Tauri dev build succeeds; new provider visible; smoke #1 passes end-to-end.
