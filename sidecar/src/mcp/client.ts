/**
 * McpClientManager — manages connections to MCP tool servers.
 *
 * Supports two kinds of servers:
 *   - External: stdio child processes via @modelcontextprotocol/sdk
 *   - Native: built-in implementations running in-process (no subprocess needed)
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { McpServerConfig } from "../../../shared/types/models";
import type { BuiltinToolDef } from "./builtins";

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  serverId: string;
}

export interface McpToolResult {
  content: string;
  isError: boolean;
}

// ── External server (stdio subprocess) ───────────────────────────────

interface ManagedServer {
  client: Client;
  transport: StdioClientTransport;
  tools: McpToolDefinition[];
}

// ── Native server (in-process) ────────────────────────────────────────

interface NativeServer {
  tools: McpToolDefinition[];
  handlers: Map<string, (args: Record<string, unknown>) => Promise<McpToolResult>>;
}

// ── Manager ───────────────────────────────────────────────────────────

class McpClientManager {
  private servers = new Map<string, ManagedServer>();
  private natives = new Map<string, NativeServer>();

  /**
   * Register a native (in-process) tool server. Always connected; never spawns
   * a subprocess. Registered tools are immediately available.
   */
  registerNative(id: string, tools: BuiltinToolDef[]): void {
    const handlers = new Map(tools.map((t) => [t.name, t.handler.bind(t)]));
    const defs: McpToolDefinition[] = tools.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
      serverId: id,
    }));
    this.natives.set(id, { tools: defs, handlers });
  }

  /**
   * Connect to an external MCP server. Spawns the process, performs handshake,
   * and caches available tools.
   */
  async connect(id: string, config: McpServerConfig): Promise<void> {
    // Disconnect existing if reconnecting
    if (this.servers.has(id)) {
      await this.disconnect(id);
    }

    const transport = new StdioClientTransport({
      command: config.command,
      args: config.args,
      env: { ...process.env, ...(config.env ?? {}) } as Record<string, string>,
    });

    const client = new Client(
      { name: "agent-workbench", version: "0.1.0" },
      { capabilities: {} },
    );

    await client.connect(transport);

    const toolsResult = await client.listTools();
    const tools: McpToolDefinition[] = (toolsResult.tools ?? []).map((t) => ({
      name: t.name,
      description: t.description ?? "",
      inputSchema: (t.inputSchema ?? {}) as Record<string, unknown>,
      serverId: id,
    }));

    this.servers.set(id, { client, transport, tools });
  }

  /**
   * Disconnect from an external MCP server and clean up.
   */
  async disconnect(id: string): Promise<void> {
    const server = this.servers.get(id);
    if (!server) return;
    try {
      await server.client.close();
    } catch {
      // Ignore close errors
    }
    this.servers.delete(id);
  }

  /**
   * Disconnect all external servers.
   */
  async disconnectAll(): Promise<void> {
    const ids = [...this.servers.keys()];
    await Promise.all(ids.map((id) => this.disconnect(id)));
  }

  /**
   * List tools from all connected servers (external + native), optionally
   * filtered to specific server IDs. Native servers are always included unless
   * explicitly filtered out.
   */
  listTools(serverIds?: string[]): McpToolDefinition[] {
    const tools: McpToolDefinition[] = [];

    for (const [id, server] of this.natives) {
      if (serverIds && !serverIds.includes(id)) continue;
      tools.push(...server.tools);
    }

    for (const [id, server] of this.servers) {
      if (serverIds && !serverIds.includes(id)) continue;
      tools.push(...server.tools);
    }

    return tools;
  }

  /**
   * Execute a tool. Checks native servers first, then external servers.
   */
  async callTool(toolName: string, args: Record<string, unknown>): Promise<McpToolResult> {
    // Native servers first
    for (const [, server] of this.natives) {
      const handler = server.handlers.get(toolName);
      if (handler) return handler(args);
    }

    // External servers
    for (const [, server] of this.servers) {
      const tool = server.tools.find((t) => t.name === toolName);
      if (!tool) continue;

      const result = await server.client.callTool({
        name: toolName,
        arguments: args,
      });

      const contentParts = (result.content ?? []) as Array<{
        type: string;
        text?: string;
        data?: string;
        mimeType?: string;
      }>;
      const pieces: string[] = [];
      for (const part of contentParts) {
        if (part.type === "text" && part.text) {
          pieces.push(part.text);
        } else if (part.type === "image") {
          // Describe the image so text-only models know it exists
          pieces.push(`[Image: ${part.mimeType ?? "image/png"}]`);
        } else if (part.type === "resource" || part.type === "blob") {
          pieces.push(`[Resource: ${part.mimeType ?? "unknown"}]`);
        } else {
          pieces.push(JSON.stringify(part));
        }
      }

      return {
        content: pieces.join("\n") || JSON.stringify(result.content),
        isError: result.isError === true,
      };
    }

    return {
      content: `Tool not found: ${toolName}`,
      isError: true,
    };
  }

  /**
   * IDs of all connected servers (external + native).
   */
  getConnectedServerIds(): string[] {
    return [...this.natives.keys(), ...this.servers.keys()];
  }

  /**
   * Returns true if the server is connected (external) or registered (native).
   */
  isConnected(id: string): boolean {
    return this.natives.has(id) || this.servers.has(id);
  }
}

// Singleton instance
export const mcpManager = new McpClientManager();
