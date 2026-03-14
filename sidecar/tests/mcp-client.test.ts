import { describe, expect, test } from "bun:test";

// We can't test with real MCP servers in unit tests, but we can verify the module loads
describe("McpClientManager", () => {
  test("module exports mcpManager singleton", async () => {
    const { mcpManager } = await import("../src/mcp/client");
    expect(mcpManager).toBeDefined();
    expect(typeof mcpManager.connect).toBe("function");
    expect(typeof mcpManager.disconnect).toBe("function");
    expect(typeof mcpManager.listTools).toBe("function");
    expect(typeof mcpManager.callTool).toBe("function");
  });

  test("listTools returns empty array when no servers connected", async () => {
    const { mcpManager } = await import("../src/mcp/client");
    expect(mcpManager.listTools()).toEqual([]);
  });

  test("getConnectedServerIds returns empty array initially", async () => {
    const { mcpManager } = await import("../src/mcp/client");
    expect(mcpManager.getConnectedServerIds()).toEqual([]);
  });

  test("callTool returns error for unknown tool", async () => {
    const { mcpManager } = await import("../src/mcp/client");
    const result = await mcpManager.callTool("nonexistent_tool", {});
    expect(result.isError).toBe(true);
    expect(result.content).toContain("not found");
  });
});
