# Tool Use & MCP Server Integration — Design

**Date:** 2026-03-05
**Status:** Approved

## Problem

Agent runs are currently single-turn text generation with no tool access. Skills like "summarize AI news" can't actually fetch content. The app needs tool use to make agent execution meaningful.

## Approach

**Pure MCP client architecture.** The sidecar becomes an MCP client that connects to MCP servers (both bundled and user-added). No custom tool implementations — leverage the existing MCP ecosystem.

## 1. MCP Client (`sidecar/src/tools/mcp-client.ts`)

The sidecar uses `@modelcontextprotocol/sdk` to connect to MCP servers via stdio transport.

### Bundled MCP Servers

Pre-configured servers that ship with the app. Use `npx -y` for auto-install on first use.

| Server | Package | Tools | Default |
|--------|---------|-------|---------|
| filesystem | `@modelcontextprotocol/server-filesystem` | read_file, write_file, edit_file, list_directory, search_files, move_file, get_file_info | enabled |
| fetch | `@anthropic/mcp-server-fetch` | fetch (URL → markdown/text) | enabled |
| shell | `@modelcontextprotocol/server-shell` | run_command, run_script | enabled |
| git | `@modelcontextprotocol/server-git` | git_status, git_log, git_diff, git_commit, git_branch, etc. | enabled |
| brave-search | `@modelcontextprotocol/server-brave-search` | brave_web_search | disabled (needs API key) |

### Server Config

Stored in workspace settings (`WorkspaceSettings.mcpServers`):

```typescript
interface McpServerConfig {
  command: string;
  args: string[];
  env?: Record<string, string>;
  enabled: boolean;
}
```

`${rootPath}` in args is resolved to workspace root at startup. `${vault:key-name}` in env is resolved from the vault at runtime.

### Lifecycle

1. On workspace load → read config → start enabled servers as child processes
2. On start → `initialize` + `tools/list` → cache tool definitions
3. On `executeTool(name, input)` → route to owning server via `tools/call`
4. On workspace unload → gracefully shut down servers

### RPC Surface (new methods)

- `listMcpServers` — configured servers + status
- `addMcpServer` / `updateMcpServer` / `removeMcpServer` — CRUD
- `toggleMcpServer` — enable/disable
- `restartMcpServer` — restart a single server
- `listAvailableTools` — all discovered tools from running servers

## 2. Tool Use Loop (`sidecar/src/agents/runner.ts`)

The runner becomes a multi-turn loop.

### Flow

```
1. Collect tool definitions from MCP client (all running servers)
2. Send messages + tools to adapter
3. Stream response:
   - text → accumulate to output
   - tool_call → collect into pending batch
   - done → if pending tool calls, go to 4. else finish.
4. For each pending tool call:
   a. Guardian evaluates → allow/flag/block/escalate
   b. Blocked → send error result to model
   c. Allowed/flagged → MCP client executes → get result
   d. Escalated → pause, wait for user approval
   e. Emit trace events
5. Append tool_call + tool_result messages to conversation
6. Go to 2 (next turn)

Exit conditions (whichever first):
- Model responds with no tool calls → done
- Turn limit reached (default 25, configurable)
- Token budget exhausted
- Abort signal
```

### Type Changes

**AdapterRunOptions** — add tools:
```typescript
interface AdapterRunOptions {
  // ...existing...
  tools?: ToolDefinition[];
}
```

**AdapterMessage** — extend for tool results:
```typescript
interface AdapterMessage {
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  toolCallId?: string;
  toolCalls?: ToolCall[];
}
```

**RunConfig** — add tool settings:
```typescript
interface RunConfig {
  // ...existing...
  enabledServers: string[];
  maxToolTurns: number;  // default 25
}
```

### Adapter Changes

Each adapter must translate `tools` to its native format:
- **Anthropic**: `tools` array with `input_schema`, handle `tool_use` content blocks (fix: must capture tool input from `content_block_delta`, not just name)
- **OpenAI**: `tools` array with `function` objects, handle `tool_calls` in delta
- **Ollama/LM Studio**: Same as OpenAI (OpenAI-compatible)

## 3. Guardian Gating

Guardian decisions now gate execution rather than just flagging.

| Decision | Action |
|----------|--------|
| Allow | Execute immediately |
| Flag | Execute + warn user in trace |
| Block | Don't execute, send error result to model |
| Escalate | Pause run, emit `run:approval_required`, wait for user response |

### Escalation Flow

1. Runner emits `run:approval_required` with tool call details
2. Runner awaits `approveToolCall(runId, callId)` / `denyToolCall(runId, callId)` RPC
3. Frontend shows approval UI on ExecutionPage
4. Timeout: 60s → auto-deny

### Rule Mapping to MCP Tools

- Shell server tools → existing shell rules (block destructive, escalate sudo)
- Filesystem tools → flag writes outside workspace
- Fetch tools → flag network access rule
- Git tools → escalate push/force-push, allow reads

## 4. UI Changes

### RunConfigPage — Tools Section

Between Skills and Prompt. Shows enabled MCP servers as toggle rows:
- Server name + tool count + on/off toggle
- Clicking name expands to show individual tools
- "Add MCP Server" button for custom servers
- Per-run toggle state (defaults from workspace config)

### ExecutionPage — Expandable Trace Events

Tool calls become expandable in the trace panel:
- Collapsed: tool name + duration
- Expanded: input JSON, output text, guardian status
- Escalation: inline approval/deny buttons

### SettingsPage — MCP Server Management

New "Tools & Servers" section:
- List configured servers with status indicators
- Add/edit/remove/restart servers
- Test connection button (start → tools/list → show tools → stop)

## 5. Prerequisite Fixes (from recommendations.md)

### JSON-RPC ID Matching (Critical)

`sidecar.rs` must match response `id` to request `id`. Currently reads next response off shared channel without verification. Tool use loop makes rapid calls — will cause response mix-ups.

### WorkspaceId on Runs

Runner must receive and store `workspaceId` so MCP servers know the workspace root for sandboxing.

### Anthropic Tool Input Parsing

Current adapter only captures tool name from `content_block_start`, not parameters. Must accumulate `input_json_delta` from `content_block_delta` events and parse the complete input.

## Implementation Order

1. **Fix prerequisites** — JSON-RPC ID matching, workspaceId on runs, Anthropic tool parsing
2. **MCP client** — server lifecycle, tool discovery, tool execution
3. **Tool use loop** — multi-turn runner with message accumulation
4. **Adapter tool support** — Anthropic + OpenAI + Ollama tool definition translation
5. **Guardian gating** — block/escalate execution flow, approval RPC
6. **UI: RunConfigPage tools section** — server toggles, tool count display
7. **UI: ExecutionPage trace** — expandable tool events, approval UI
8. **UI: Settings MCP management** — CRUD, status, test connection
