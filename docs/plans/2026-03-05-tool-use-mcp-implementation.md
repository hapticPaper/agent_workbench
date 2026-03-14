# Tool Use & MCP Integration — Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Enable agent runs to use tools via MCP servers, with a multi-turn tool use loop, guardian-gated execution, and UI for managing servers/tools.

**Architecture:** Sidecar becomes an MCP client using `@modelcontextprotocol/sdk`. Bundled MCP servers (filesystem, fetch, shell, git) provide tools. Runner orchestrates a multi-turn loop: model → tool calls → guardian gate → MCP execute → results → model. UI exposes server toggles on RunConfigPage and expandable tool trace on ExecutionPage.

**Tech Stack:** `@modelcontextprotocol/sdk` (MCP client), Bun runtime (sidecar), `bun:test` (sidecar tests), Vitest (frontend tests), Rust (sidecar.rs JSON-RPC fix)

**Design Doc:** `docs/plans/2026-03-05-tool-use-mcp-design.md`

---

## Phase 1: Prerequisites

### Task 1: Set up test infrastructure

**Files:**
- Create: `sidecar/tests/tools/mcp-client.test.ts`
- Create: `sidecar/bunfig.toml`
- Modify: `sidecar/package.json`

**Step 1: Add test script to sidecar package.json**

In `sidecar/package.json`, add to `"scripts"`:
```json
"test": "bun test"
```

**Step 2: Create bunfig.toml for test config**

```toml
[test]
root = "./tests"
```

**Step 3: Verify test runner works with a smoke test**

Create `sidecar/tests/smoke.test.ts`:
```typescript
import { describe, it, expect } from "bun:test";

describe("smoke", () => {
  it("runs", () => {
    expect(1 + 1).toBe(2);
  });
});
```

Run: `cd sidecar && bun test`
Expected: PASS

**Step 4: Commit**

```bash
git add sidecar/tests/ sidecar/package.json sidecar/bunfig.toml
git commit -m "chore: add bun test infrastructure for sidecar"
```

---

### Task 2: Fix JSON-RPC ID matching in sidecar.rs

The Rust sidecar manager sends a request with `id: N` but reads the NEXT response off a shared channel without verifying the `id` matches. If multiple concurrent calls happen (e.g., from tool use loop), responses get crossed.

**Files:**
- Modify: `src-tauri/src/sidecar.rs`

**Step 1: Add request ID to call and match on response**

The fix: store the `req_id` before releasing the writer lock, then in the response loop, check `response["id"] == req_id`. If the ID doesn't match, it's a response for a different concurrent call — but since we hold `response_rx` mutex during recv, calls are actually serialized. The real fix is to verify the ID defensively and log a warning if mismatched.

In `sidecar.rs`, modify the `call` method. After `writer.next_id += 1`, save `req_id` outside the writer lock scope:

```rust
pub fn call(
    &self,
    method: &str,
    params: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    // Send the request (hold writer lock briefly)
    let req_id = {
        let mut guard = self.writer.lock().unwrap();
        let writer = guard
            .as_mut()
            .ok_or_else(|| "Sidecar not started".to_string())?;

        let req_id = writer.next_id;
        writer.next_id += 1;

        let request = serde_json::json!({
            "jsonrpc": "2.0",
            "id": req_id,
            "method": method,
            "params": params.unwrap_or(serde_json::Value::Null),
        });

        let request_str = serde_json::to_string(&request)
            .map_err(|e| format!("Serialize error: {}", e))?;

        writer
            .stdin
            .write_all(format!("{}\n", request_str).as_bytes())
            .map_err(|e| format!("Write error: {}", e))?;

        writer
            .stdin
            .flush()
            .map_err(|e| format!("Flush error: {}", e))?;

        req_id
    };

    // Wait for the matching response from the reader thread
    let rx_guard = self.response_rx.lock().unwrap();
    let rx = rx_guard
        .as_ref()
        .ok_or_else(|| "Sidecar not started".to_string())?;

    loop {
        match rx.recv() {
            Ok(SidecarLine::Response(response)) => {
                // Verify response ID matches our request
                let resp_id = response.get("id").and_then(|v| v.as_u64()).unwrap_or(0);
                if resp_id != req_id {
                    log::warn!(
                        "[sidecar] Response ID mismatch: expected {}, got {}. Dropping.",
                        req_id, resp_id
                    );
                    continue; // Skip mismatched, wait for ours
                }

                if let Some(error) = response.get("error") {
                    return Err(format!("RPC error: {}", error));
                }

                return Ok(response
                    .get("result")
                    .cloned()
                    .unwrap_or(serde_json::Value::Null));
            }
            Ok(SidecarLine::Closed) => {
                return Err("Sidecar process exited".to_string());
            }
            Err(_) => {
                return Err("Sidecar reader thread disconnected".to_string());
            }
        }
    }
}
```

**Step 2: Build and verify**

Run: `cd src-tauri && cargo build 2>&1 | tail -5`
Expected: Compiles clean

**Step 3: Commit**

```bash
git add src-tauri/src/sidecar.rs
git commit -m "fix: match JSON-RPC response ID to request ID in sidecar manager"
```

---

### Task 3: Add workspaceId to StartRunParams and plumb through

**Files:**
- Modify: `sidecar/src/agents/runner.ts:20-26,34-47`
- Modify: `sidecar/index.ts:72-80`
- Modify: `shared/types/models.ts:114-124`
- Modify: `src/routes/RunConfigPage.tsx` (pass workspaceId)

**Step 1: Add enabledServers and maxToolTurns to RunConfig in shared types**

In `shared/types/models.ts`, extend `RunConfig`:
```typescript
export interface RunConfig {
  providerId: string;
  modelId: string;
  skillIds: string[];
  playbookId: string | null;
  prompt: string;
  isolationLevel: IsolationLevel;
  secretIds: string[];
  temperature?: number;
  maxTokens?: number;
  enabledServers?: string[];
  maxToolTurns?: number;
}
```

**Step 2: Add workspaceId to StartRunParams**

In `sidecar/src/agents/runner.ts`, add to `StartRunParams`:
```typescript
export interface StartRunParams {
  config: RunConfig;
  apiKey?: string;
  systemPrompt?: string;
  skillContents?: string[];
  workspaceId?: string;
  workspaceRootPath?: string;
}
```

**Step 3: Set workspaceId on the run object**

In `startRun()`, change line 47:
```typescript
workspaceId: params.workspaceId ?? "",
```

**Step 4: Pass workspaceId from sidecar index.ts**

In `sidecar/index.ts`, the `startRun` case already passes `p` as `StartRunParams`. Extend the frontend `handleLaunch` in `RunConfigPage.tsx` to include `workspaceId` and `workspaceRootPath` in the `startRun` sidecar call:

```typescript
const result = await sidecarCall<{ runId: string }>("startRun", {
  config,
  apiKey,
  systemPrompt: systemPrompt.trim() || undefined,
  skillContents: skillContents.length > 0 ? skillContents : undefined,
  workspaceId: activeWorkspaceId,
  workspaceRootPath: activeWorkspace.settings.rootPath,
});
```

**Step 5: Build and verify**

Run: `npx tsc --noEmit && cd sidecar && npx tsc --noEmit`
Expected: Clean

**Step 6: Commit**

```bash
git add shared/types/models.ts sidecar/src/agents/runner.ts sidecar/index.ts src/routes/RunConfigPage.tsx
git commit -m "feat: plumb workspaceId and tool config into RunConfig and StartRunParams"
```

---

### Task 4: Add MCP server config to WorkspaceSettings

**Files:**
- Modify: `shared/types/models.ts:18-24`

**Step 1: Add McpServerConfig type and extend WorkspaceSettings**

In `shared/types/models.ts`, add after `WorkspaceSettings`:
```typescript
export interface McpServerConfig {
  command: string;
  args: string[];
  env?: Record<string, string>;
  enabled: boolean;
}

export interface WorkspaceSettings {
  rootPath: string;
  defaultProviderId: string | null;
  defaultModelId: string | null;
  defaultIsolationLevel: IsolationLevel;
  guardianEnabled: boolean;
  mcpServers?: Record<string, McpServerConfig>;
}
```

**Step 2: Build and verify**

Run: `npx tsc --noEmit && cd sidecar && npx tsc --noEmit`
Expected: Clean

**Step 3: Commit**

```bash
git add shared/types/models.ts
git commit -m "feat: add McpServerConfig type to WorkspaceSettings"
```

---

## Phase 2: MCP Client

### Task 5: Install MCP SDK and create MCP client module

**Files:**
- Modify: `sidecar/package.json` (add dependency)
- Create: `sidecar/src/tools/mcp-client.ts`
- Create: `sidecar/src/tools/bundled-servers.ts`
- Create: `sidecar/tests/tools/mcp-client.test.ts`

**Step 1: Install @modelcontextprotocol/sdk**

```bash
cd sidecar && bun add @modelcontextprotocol/sdk
```

**Step 2: Create bundled server defaults**

Create `sidecar/src/tools/bundled-servers.ts`:
```typescript
import type { McpServerConfig } from "../../../shared/types/models";

/**
 * Default MCP server configurations bundled with the app.
 * ${rootPath} is resolved at runtime to the workspace root.
 */
export const BUNDLED_SERVERS: Record<string, McpServerConfig> = {
  filesystem: {
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-filesystem", "${rootPath}"],
    enabled: true,
  },
  fetch: {
    command: "npx",
    args: ["-y", "@anthropic/mcp-server-fetch"],
    enabled: true,
  },
  shell: {
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-everything"],
    enabled: true,
  },
  git: {
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-git", "--repository", "${rootPath}"],
    enabled: true,
  },
  "brave-search": {
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-brave-search"],
    env: { BRAVE_API_KEY: "" },
    enabled: false,
  },
};
```

Note: Verify exact package names before implementation. The `server-shell` package name may differ — check npmjs.com for the correct `@modelcontextprotocol/server-*` or `@anthropic/mcp-server-*` package. Use context7 MCP to look up the latest MCP SDK docs for the correct client API.

**Step 3: Create MCP client**

Create `sidecar/src/tools/mcp-client.ts`:
```typescript
/**
 * MCP Client — manages connections to MCP servers and routes tool calls.
 * Uses @modelcontextprotocol/sdk for the MCP protocol over stdio.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { McpServerConfig } from "../../../shared/types/models";
import { BUNDLED_SERVERS } from "./bundled-servers";

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  serverName: string;
}

export interface ToolExecutionResult {
  success: boolean;
  output: string;
  durationMs: number;
}

interface ServerConnection {
  client: Client;
  transport: StdioClientTransport;
  tools: ToolDefinition[];
  status: "starting" | "running" | "stopped" | "error";
  error?: string;
}

export class McpClientManager {
  private connections = new Map<string, ServerConnection>();
  private rootPath: string;

  constructor(rootPath: string) {
    this.rootPath = rootPath;
  }

  /** Resolve ${rootPath} and ${vault:...} placeholders in args/env. */
  private resolveConfig(config: McpServerConfig): { args: string[]; env: Record<string, string> } {
    const args = config.args.map((a) => a.replace("${rootPath}", this.rootPath));
    const env: Record<string, string> = {};
    if (config.env) {
      for (const [k, v] of Object.entries(config.env)) {
        env[k] = v.replace("${rootPath}", this.rootPath);
      }
    }
    return { args, env };
  }

  /** Start a single MCP server and discover its tools. */
  async startServer(name: string, config: McpServerConfig): Promise<void> {
    if (this.connections.has(name)) {
      await this.stopServer(name);
    }

    const { args, env } = this.resolveConfig(config);
    const conn: ServerConnection = {
      client: new Client({ name: `agent-workbench-${name}`, version: "0.1.0" }),
      transport: new StdioClientTransport({
        command: config.command,
        args,
        env: { ...process.env, ...env },
      }),
      tools: [],
      status: "starting",
    };

    this.connections.set(name, conn);

    try {
      await conn.client.connect(conn.transport);
      const toolsResult = await conn.client.listTools();
      conn.tools = (toolsResult.tools ?? []).map((t) => ({
        name: t.name,
        description: t.description ?? "",
        inputSchema: (t.inputSchema as Record<string, unknown>) ?? {},
        serverName: name,
      }));
      conn.status = "running";
    } catch (err) {
      conn.status = "error";
      conn.error = err instanceof Error ? err.message : String(err);
      throw err;
    }
  }

  /** Stop a single MCP server. */
  async stopServer(name: string): Promise<void> {
    const conn = this.connections.get(name);
    if (!conn) return;
    try {
      await conn.transport.close();
    } catch {
      // ignore close errors
    }
    this.connections.delete(name);
  }

  /** Start all enabled servers from config, merging with bundled defaults. */
  async startEnabledServers(
    userConfig: Record<string, McpServerConfig> | undefined,
    enabledOverride?: string[],
  ): Promise<void> {
    const merged = { ...BUNDLED_SERVERS, ...userConfig };
    const errors: string[] = [];

    for (const [name, config] of Object.entries(merged)) {
      // If enabledOverride is provided, only start those servers
      const shouldStart = enabledOverride
        ? enabledOverride.includes(name)
        : config.enabled;

      if (!shouldStart) continue;

      try {
        await this.startServer(name, config);
      } catch (err) {
        errors.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (errors.length > 0) {
      console.error("[mcp-client] Some servers failed to start:", errors.join("; "));
    }
  }

  /** Stop all running servers. */
  async stopAll(): Promise<void> {
    const names = [...this.connections.keys()];
    await Promise.all(names.map((n) => this.stopServer(n)));
  }

  /** Get all tool definitions from all running servers. */
  allTools(): ToolDefinition[] {
    const tools: ToolDefinition[] = [];
    for (const conn of this.connections.values()) {
      if (conn.status === "running") {
        tools.push(...conn.tools);
      }
    }
    return tools;
  }

  /** Execute a tool by name, routing to the correct server. */
  async executeTool(
    toolName: string,
    input: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<ToolExecutionResult> {
    const start = Date.now();

    // Find which server owns this tool
    let ownerName: string | undefined;
    let ownerConn: ServerConnection | undefined;
    for (const [name, conn] of this.connections) {
      if (conn.tools.some((t) => t.name === toolName)) {
        ownerName = name;
        ownerConn = conn;
        break;
      }
    }

    if (!ownerConn || !ownerName) {
      return {
        success: false,
        output: `Tool "${toolName}" not found in any running MCP server.`,
        durationMs: Date.now() - start,
      };
    }

    try {
      const result = await ownerConn.client.callTool({ name: toolName, arguments: input });
      const outputText = (result.content as Array<{ type: string; text?: string }>)
        ?.filter((c) => c.type === "text")
        .map((c) => c.text ?? "")
        .join("\n") ?? JSON.stringify(result.content);

      return {
        success: !result.isError,
        output: outputText,
        durationMs: Date.now() - start,
      };
    } catch (err) {
      return {
        success: false,
        output: `Tool execution error: ${err instanceof Error ? err.message : String(err)}`,
        durationMs: Date.now() - start,
      };
    }
  }

  /** Get status of all configured servers. */
  getServerStatuses(): Array<{ name: string; status: string; toolCount: number; error?: string }> {
    const statuses: Array<{ name: string; status: string; toolCount: number; error?: string }> = [];
    for (const [name, conn] of this.connections) {
      statuses.push({
        name,
        status: conn.status,
        toolCount: conn.tools.length,
        error: conn.error,
      });
    }
    return statuses;
  }
}
```

**Step 4: Write basic tests**

Create `sidecar/tests/tools/mcp-client.test.ts`:
```typescript
import { describe, it, expect } from "bun:test";
import { McpClientManager } from "../../src/tools/mcp-client";

describe("McpClientManager", () => {
  it("initializes with rootPath", () => {
    const mgr = new McpClientManager("/tmp/test-workspace");
    expect(mgr.allTools()).toEqual([]);
  });

  it("returns empty statuses when no servers running", () => {
    const mgr = new McpClientManager("/tmp/test-workspace");
    expect(mgr.getServerStatuses()).toEqual([]);
  });

  it("executeTool returns error for unknown tool", async () => {
    const mgr = new McpClientManager("/tmp/test-workspace");
    const result = await mgr.executeTool("nonexistent_tool", {});
    expect(result.success).toBe(false);
    expect(result.output).toContain("not found");
  });
});
```

**Step 5: Run tests**

Run: `cd sidecar && bun test`
Expected: PASS

**Step 6: Type-check**

Run: `cd sidecar && npx tsc --noEmit`
Expected: Clean

**Step 7: Commit**

```bash
git add sidecar/src/tools/ sidecar/tests/tools/ sidecar/package.json sidecar/bun.lock
git commit -m "feat: add MCP client manager with bundled server configs"
```

---

### Task 6: Wire MCP client into sidecar RPC surface

**Files:**
- Modify: `sidecar/index.ts`

**Step 1: Add MCP RPC handlers**

In `sidecar/index.ts`, import McpClientManager and add a module-level instance holder. Add RPC methods: `listMcpServers`, `listAvailableTools`, `startMcpServers`, `stopMcpServers`, `toggleMcpServer`, `restartMcpServer`.

Add before `handleRpc`:
```typescript
import { McpClientManager } from "./src/tools/mcp-client";
let mcpManager: McpClientManager | null = null;
```

Add cases in `handleRpc` switch (before `default`):
```typescript
case "startMcpServers": {
  const { rootPath, serverConfig, enabledServers } = params as {
    rootPath: string;
    serverConfig?: Record<string, McpServerConfig>;
    enabledServers?: string[];
  };
  if (!rootPath) throw new Error("startMcpServers requires rootPath");
  if (mcpManager) await mcpManager.stopAll();
  mcpManager = new McpClientManager(rootPath);
  await mcpManager.startEnabledServers(serverConfig, enabledServers);
  return { servers: mcpManager.getServerStatuses(), tools: mcpManager.allTools() };
}

case "stopMcpServers": {
  if (mcpManager) {
    await mcpManager.stopAll();
    mcpManager = null;
  }
  return { ok: true };
}

case "listAvailableTools": {
  if (!mcpManager) return [];
  return mcpManager.allTools();
}

case "listMcpServers": {
  if (!mcpManager) return [];
  return mcpManager.getServerStatuses();
}
```

Import `McpServerConfig` type from shared types.

**Step 2: Type-check**

Run: `cd sidecar && npx tsc --noEmit`
Expected: Clean

**Step 3: Commit**

```bash
git add sidecar/index.ts
git commit -m "feat: expose MCP server management via sidecar RPC"
```

---

## Phase 3: Tool Use Loop

### Task 7: Extend AdapterRunOptions and AdapterMessage for tools

**Files:**
- Modify: `sidecar/src/agents/adapter.ts`
- Modify: `sidecar/src/guardian/monitor.ts` (AdapterEvent — add toolCallId)

**Step 1: Add tools to AdapterRunOptions and extend AdapterMessage**

In `sidecar/src/agents/adapter.ts`:
```typescript
export interface ToolDefinitionForAdapter {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface AdapterMessage {
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  toolCallId?: string;
  toolCalls?: ToolCall[];
}

export interface AdapterRunOptions {
  apiKey?: string;
  model: string;
  messages: AdapterMessage[];
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  baseUrl?: string;
  signal?: AbortSignal;
  tools?: ToolDefinitionForAdapter[];
}
```

**Step 2: Add toolCallId to AdapterEvent**

In `sidecar/src/guardian/monitor.ts`, extend `AdapterEvent`:
```typescript
export interface AdapterEvent {
  type: "text" | "tool_call" | "tool_result" | "error" | "done";
  content?: string;
  toolName?: string;
  toolCallId?: string;
  toolInput?: Record<string, unknown>;
  guardianResult?: EvaluationResult;
}
```

**Step 3: Type-check**

Run: `cd sidecar && npx tsc --noEmit`
Expected: Clean (may need to fix adapter imports in existing adapters)

**Step 4: Commit**

```bash
git add sidecar/src/agents/adapter.ts sidecar/src/guardian/monitor.ts
git commit -m "feat: extend adapter types for tool definitions and tool call IDs"
```

---

### Task 8: Update Anthropic adapter for tool use

**Files:**
- Modify: `sidecar/src/agents/adapters/anthropic.ts`

**Step 1: Add tool definitions to API call and handle tool_use content blocks**

The Anthropic adapter needs to:
1. Convert `options.tools` to Anthropic's `tools` format
2. Properly capture tool_use content blocks (name, id, and accumulated input)
3. Yield `tool_call` events with complete input

Replace the `run` method in `anthropic.ts` — key changes:
- Add `tools` to the `client.messages.stream()` call if `options.tools` is provided
- Track `tool_use` blocks across `content_block_start` + `content_block_delta` events
- Buffer input JSON deltas and parse on `content_block_stop`
- Yield complete `tool_call` event with `toolCallId`, `toolName`, `toolInput`

```typescript
async *run(options: AdapterRunOptions): AsyncGenerator<AdapterEvent> {
  const client = new Anthropic({
    apiKey: options.apiKey,
    ...(options.baseUrl && { baseURL: options.baseUrl }),
  });

  const messages: Anthropic.MessageParam[] = options.messages
    .filter((m) => m.role !== "system")
    .map((m) => {
      if (m.role === "tool") {
        return {
          role: "user" as const,
          content: [{
            type: "tool_result" as const,
            tool_use_id: m.toolCallId ?? "",
            content: m.content,
          }],
        };
      }
      if (m.role === "assistant" && m.toolCalls?.length) {
        const content: Anthropic.ContentBlockParam[] = [];
        if (m.content) content.push({ type: "text", text: m.content });
        for (const tc of m.toolCalls) {
          content.push({
            type: "tool_use",
            id: tc.id,
            name: tc.name,
            input: tc.input,
          });
        }
        return { role: "assistant" as const, content };
      }
      return {
        role: m.role as "user" | "assistant",
        content: m.content,
      };
    });

  const tools: Anthropic.Tool[] | undefined = options.tools?.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.inputSchema as Anthropic.Tool.InputSchema,
  }));

  try {
    const stream = client.messages.stream({
      model: options.model,
      max_tokens: options.maxTokens ?? 4096,
      ...(options.temperature !== undefined && { temperature: options.temperature }),
      ...(options.systemPrompt && { system: options.systemPrompt }),
      messages,
      ...(tools && tools.length > 0 && { tools }),
    });

    if (options.signal) {
      options.signal.addEventListener("abort", () => stream.abort(), { once: true });
    }

    // Track current tool_use block being built
    let currentToolId = "";
    let currentToolName = "";
    let currentToolInput = "";

    for await (const event of stream) {
      switch (event.type) {
        case "content_block_start": {
          const block = event.content_block;
          if (block.type === "tool_use") {
            currentToolId = block.id;
            currentToolName = block.name;
            currentToolInput = "";
          }
          break;
        }

        case "content_block_delta": {
          const delta = event.delta;
          if (delta.type === "text_delta") {
            yield { type: "text", content: delta.text };
          } else if (delta.type === "input_json_delta") {
            currentToolInput += delta.partial_json;
          }
          break;
        }

        case "content_block_stop": {
          if (currentToolName) {
            let parsedInput: Record<string, unknown> = {};
            try {
              parsedInput = JSON.parse(currentToolInput || "{}");
            } catch { /* empty */ }
            yield {
              type: "tool_call",
              toolCallId: currentToolId,
              toolName: currentToolName,
              toolInput: parsedInput,
            };
            currentToolId = "";
            currentToolName = "";
            currentToolInput = "";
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
      yield { type: "error", content: error instanceof Error ? error.message : "Unknown error" };
    }
  }
}
```

**Step 2: Type-check**

Run: `cd sidecar && npx tsc --noEmit`
Expected: Clean

**Step 3: Commit**

```bash
git add sidecar/src/agents/adapters/anthropic.ts
git commit -m "feat: Anthropic adapter tool use support with proper input accumulation"
```

---

### Task 9: Update OpenAI adapter for tool use

**Files:**
- Modify: `sidecar/src/agents/adapters/openai.ts`

**Step 1: Add tool definitions to API call and handle tool_calls in response**

Key changes to the `run` method:
- Convert `options.tools` to OpenAI `functions` format
- Handle `tool` role messages in history
- Track tool_call accumulation across streaming deltas (OpenAI sends tool calls incrementally with index)
- Yield complete `tool_call` events

In the `run` method, update message building and add tools:
```typescript
async *run(options: AdapterRunOptions): AsyncGenerator<AdapterEvent> {
  const baseUrl = options.baseUrl ?? "https://api.openai.com/v1";

  const messages: Array<Record<string, unknown>> = [];

  if (options.systemPrompt) {
    messages.push({ role: "system", content: options.systemPrompt });
  }

  for (const m of options.messages) {
    if (m.role === "tool") {
      messages.push({
        role: "tool",
        tool_call_id: m.toolCallId,
        content: m.content,
      });
    } else if (m.role === "assistant" && m.toolCalls?.length) {
      messages.push({
        role: "assistant",
        content: m.content || null,
        tool_calls: m.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: { name: tc.name, arguments: JSON.stringify(tc.input) },
        })),
      });
    } else {
      messages.push({ role: m.role, content: m.content });
    }
  }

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
    ...(options.temperature !== undefined && { temperature: options.temperature }),
    ...(options.maxTokens && { max_completion_tokens: options.maxTokens }),
    ...(tools && tools.length > 0 && { tools }),
  };

  // ... rest of streaming logic stays similar but:
  // Track tool_calls accumulation:
  // - delta.tool_calls is an array with {index, id?, function?: {name?, arguments?}}
  // - Accumulate arguments per index until done
  // - On stream end, yield tool_call events for each accumulated call
```

The tool call accumulation needs a `Map<number, {id: string, name: string, args: string}>` that builds up as deltas arrive. On `[DONE]`, yield each accumulated tool call as a `tool_call` event.

**Step 2: Type-check**

Run: `cd sidecar && npx tsc --noEmit`
Expected: Clean

**Step 3: Commit**

```bash
git add sidecar/src/agents/adapters/openai.ts
git commit -m "feat: OpenAI adapter tool use support with streaming tool call accumulation"
```

---

### Task 10: Implement multi-turn tool use loop in runner

This is the core change. The runner's `processRun` becomes a loop.

**Files:**
- Modify: `sidecar/src/agents/runner.ts`

**Step 1: Rewrite processRun as a multi-turn loop**

```typescript
async function processRun(
  run: AgentRun,
  adapter: { run(options: AdapterRunOptions): AsyncGenerator<AdapterEvent> },
  apiKey: string | undefined,
  systemPrompt: string | undefined,
  skillContents: string[] | undefined,
  abortController: AbortController,
  mcpManager: McpClientManager | null,
): Promise<void> {
  const startTime = Date.now();
  const maxTurns = run.config.maxToolTurns ?? 25;
  const fullSystemPrompt = systemPrompt ?? "";

  // Build initial user message
  let userContent = run.config.prompt;
  if (skillContents && skillContents.length > 0) {
    const skillBlock = skillContents
      .map((s, i) => `<skill${skillContents.length > 1 ? ` index="${i + 1}"` : ""}>\n${s}\n</skill>`)
      .join("\n\n");
    userContent = `${skillBlock}\n\n---\n\nUser prompt: ${run.config.prompt}`;
  }

  // Conversation history for multi-turn
  const messages: AdapterMessage[] = [{ role: "user", content: userContent }];

  // Get tool definitions from MCP
  const tools: ToolDefinitionForAdapter[] = mcpManager
    ? mcpManager.allTools().map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
      }))
    : [];

  let turn = 0;

  while (turn < maxTurns) {
    if (abortController.signal.aborted) break;

    const adapterOptions: AdapterRunOptions = {
      apiKey,
      model: run.config.modelId,
      messages: [...messages],
      systemPrompt: fullSystemPrompt,
      temperature: run.config.temperature,
      maxTokens: run.config.maxTokens,
      signal: abortController.signal,
      ...(tools.length > 0 && { tools }),
    };

    const rawStream = adapter.run(adapterOptions);
    const guardedStream = withGuardian(run.id, rawStream);

    // Collect this turn's text and tool calls
    let turnText = "";
    const pendingToolCalls: Array<{
      id: string;
      name: string;
      input: Record<string, unknown>;
      guardianResult?: EvaluationResult;
    }> = [];

    try {
      for await (const event of guardedStream) {
        switch (event.type) {
          case "text":
            turnText += event.content ?? "";
            handleEvent(run, event);
            break;
          case "tool_call":
            pendingToolCalls.push({
              id: event.toolCallId ?? crypto.randomUUID(),
              name: event.toolName ?? "unknown",
              input: event.toolInput ?? {},
              guardianResult: event.guardianResult,
            });
            handleEvent(run, event);
            break;
          case "error":
            handleEvent(run, event);
            break;
          case "done":
            handleEvent(run, event);
            break;
        }
      }
    } catch (err) {
      if (abortController.signal.aborted) {
        run.status = "aborted";
      } else {
        run.status = "failed";
        emitEvent("run:error", {
          runId: run.id,
          error: err instanceof Error ? err.message : "Unknown error",
        });
      }
      break;
    }

    // If no tool calls, model is done
    if (pendingToolCalls.length === 0) {
      if (run.status === "running") run.status = "completed";
      break;
    }

    // Add assistant message with tool calls to history
    messages.push({
      role: "assistant",
      content: turnText,
      toolCalls: pendingToolCalls.map((tc) => ({
        id: tc.id,
        name: tc.name,
        input: tc.input,
      })),
    });

    // Execute each tool call (or block based on guardian)
    for (const call of pendingToolCalls) {
      if (call.guardianResult?.decision === "Block") {
        // Tool was blocked — send error result to model
        const resultText = `Tool call blocked by guardian: ${call.guardianResult.reason}`;
        messages.push({
          role: "tool",
          content: resultText,
          toolCallId: call.id,
        });
        const trace: TraceEvent = {
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          type: "tool_result",
          name: call.name,
          output: resultText,
          durationMs: 0,
        };
        run.trace.push(trace);
        emitEvent("run:trace_event", { runId: run.id, trace });
        continue;
      }

      // Execute via MCP
      if (!mcpManager) {
        messages.push({
          role: "tool",
          content: "Tool execution unavailable: no MCP servers running.",
          toolCallId: call.id,
        });
        continue;
      }

      const execStart = Date.now();
      const result = await mcpManager.executeTool(call.name, call.input, abortController.signal);
      const execDuration = Date.now() - execStart;

      messages.push({
        role: "tool",
        content: result.output,
        toolCallId: call.id,
      });

      const trace: TraceEvent = {
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        type: "tool_result",
        name: call.name,
        input: call.input,
        output: result.output.slice(0, 10000), // cap trace output size
        durationMs: execDuration,
      };
      run.trace.push(trace);
      emitEvent("run:trace_event", { runId: run.id, trace });
    }

    turn++;
    emitEvent("run:turn_completed", { runId: run.id, turn, maxTurns });
  }

  if (turn >= maxTurns && run.status === "running") {
    run.status = "completed";
    emitEvent("run:trace_event", {
      runId: run.id,
      trace: {
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        type: "error",
        name: "max_turns_reached",
        output: `Reached maximum tool use turns (${maxTurns})`,
        durationMs: 0,
      },
    });
  }

  run.completedAt = new Date().toISOString();
  run.metrics.wallTimeMs = Date.now() - startTime;
  activeAbortControllers.delete(run.id);

  saveRun(run).catch((err) => {
    console.error("[runner] Failed to persist run:", err);
  });

  emitEvent("run:completed", { runId: run.id, run });
}
```

**Step 2: Update startRun to pass mcpManager**

Update `startRun` to accept and pass the MCP manager. The MCP manager instance comes from the module-level `mcpManager` in `index.ts`. Export a setter or pass it through params.

Simplest approach: add `mcpManager` to `StartRunParams` (optional), and pass it from `index.ts`.

**Step 3: Update index.ts startRun case to pass mcpManager**

```typescript
case "startRun": {
  const p = params as StartRunParams;
  if (!p?.config) throw new Error("startRun requires config");
  log(`Starting run: provider=${p.config.providerId} model=${p.config.modelId}`);
  // Start MCP servers for this run if not already running
  if (p.workspaceRootPath && p.config.enabledServers?.length) {
    if (mcpManager) await mcpManager.stopAll();
    mcpManager = new McpClientManager(p.workspaceRootPath);
    const ws = p.workspaceId ? await loadWorkspace(p.workspaceId) : null;
    await mcpManager.startEnabledServers(
      ws?.settings.mcpServers,
      p.config.enabledServers,
    );
  }
  const run = await startRun(p, mcpManager);
  return { runId: run.id };
}
```

**Step 4: Type-check**

Run: `cd sidecar && npx tsc --noEmit`
Expected: Clean

**Step 5: Commit**

```bash
git add sidecar/src/agents/runner.ts sidecar/index.ts
git commit -m "feat: multi-turn tool use loop with MCP execution and guardian gating"
```

---

## Phase 4: UI

### Task 11: Add Tools section to RunConfigPage

**Files:**
- Modify: `src/routes/RunConfigPage.tsx`

**Step 1: Add state for MCP servers and tools**

Add state:
```typescript
const [mcpServers, setMcpServers] = useState<Array<{name: string; status: string; toolCount: number; enabled: boolean}>>([]);
const [enabledServerNames, setEnabledServerNames] = useState<Set<string>>(new Set());
```

Add useEffect to load available servers when workspace changes:
```typescript
useEffect(() => {
  const rootPath = activeWorkspace?.settings.rootPath;
  if (!rootPath) return;
  // Start MCP servers to discover tools, then stop
  sidecarCall<{servers: Array<{name: string; status: string; toolCount: number}>}>(
    "startMcpServers",
    { rootPath, serverConfig: activeWorkspace.settings.mcpServers },
  ).then(({ servers }) => {
    setMcpServers(servers.map(s => ({ ...s, enabled: true })));
    setEnabledServerNames(new Set(servers.map(s => s.name)));
  }).catch(() => {});
}, [activeWorkspace?.settings.rootPath]);
```

**Step 2: Add Tools section UI between Skills and Prompt**

Render server toggles with tool counts. Each row has server name, tool count badge, and toggle switch.

**Step 3: Pass enabledServers in config on launch**

In `handleLaunch`, add to config:
```typescript
enabledServers: Array.from(enabledServerNames),
maxToolTurns: 25,
```

**Step 4: Type-check and build**

Run: `npx tsc --noEmit && npx vite build`
Expected: Clean

**Step 5: Commit**

```bash
git add src/routes/RunConfigPage.tsx
git commit -m "feat: add MCP server toggles to RunConfigPage"
```

---

### Task 12: Add expandable tool trace to ExecutionPage

**Files:**
- Modify: `src/routes/ExecutionPage.tsx`

**Step 1: Make trace events expandable**

In the trace panel, replace the flat trace list with expandable items. Tool call + tool result pairs are grouped. Clicking expands to show input/output JSON.

Key UI pattern:
```tsx
{trace.type === "tool_call" && (
  <div className="cursor-pointer" onClick={() => toggleExpand(trace.id)}>
    <div className="flex items-center gap-2">
      <span>🔧 {trace.name}</span>
      <span className="text-xs text-muted">{trace.durationMs}ms</span>
    </div>
    {expanded[trace.id] && (
      <div className="ml-4 mt-1 text-xs font-mono">
        <div>Input: {JSON.stringify(trace.input, null, 2)}</div>
        <div>Output: {String(trace.output).slice(0, 500)}</div>
      </div>
    )}
  </div>
)}
```

**Step 2: Type-check and build**

**Step 3: Commit**

```bash
git add src/routes/ExecutionPage.tsx
git commit -m "feat: expandable tool call traces in ExecutionPage"
```

---

### Task 13: Add MCP server management to SettingsPage

**Files:**
- Modify: `src/routes/SettingsPage.tsx`

**Step 1: Add "Tools & Servers" section**

Show configured MCP servers with:
- Status indicator (green/red/gray dot)
- Server name, command, tool count
- Enable/disable toggle
- Add/remove/edit server buttons
- "Test Connection" button

This section reads from and writes to `activeWorkspace.settings.mcpServers` via `updateWorkspace` RPC.

**Step 2: Type-check and build**

**Step 3: Commit**

```bash
git add src/routes/SettingsPage.tsx
git commit -m "feat: MCP server management UI in SettingsPage"
```

---

## Phase 5: Guardian Escalation (Stretch)

### Task 14: Implement guardian escalation pause/resume flow

**Files:**
- Modify: `sidecar/src/agents/runner.ts` (add approval wait)
- Modify: `sidecar/index.ts` (add approveToolCall/denyToolCall RPCs)
- Modify: `src/routes/ExecutionPage.tsx` (approval UI)
- Modify: `src/App.tsx` (listen for approval_required event)

This task implements the pause-for-approval flow when the guardian escalates a tool call. The runner emits `run:approval_required`, creates a Promise, and waits for the frontend to call `approveToolCall` or `denyToolCall` RPC which resolves the Promise.

Implementation details in the design doc, Section 4.

**Commit:**
```bash
git commit -m "feat: guardian escalation with pause-for-approval flow"
```

---

## Verification Checklist

After all tasks are complete, verify:

1. `cd sidecar && bun test` — all tests pass
2. `cd sidecar && npx tsc --noEmit` — sidecar types clean
3. `npx tsc --noEmit` — frontend types clean
4. `npx vite build` — frontend builds
5. `cd src-tauri && cargo build` — Rust builds
6. Manual test: create workspace → open RunConfigPage → see MCP server toggles → launch run with a skill that needs web fetch → verify tool calls appear in trace → verify output includes fetched content
