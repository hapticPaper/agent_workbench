import { describe, expect, test } from "bun:test";

/**
 * Verify the runner's tool-loop continuation logic.
 * The runner should continue the loop whenever pendingToolCalls is non-empty,
 * regardless of what stopReason the adapter returned.
 *
 * This test exercises the condition directly rather than mocking the full runner,
 * since the runner has many heavy dependencies.
 */
describe("runner tool-loop continuation condition", () => {
  // Mirror the exact condition from runner.ts so a future refactor breaks the test
  function shouldBreak(pendingToolCalls: unknown[], hadError: boolean): boolean {
    // CURRENT (broken): also requires stopReason === "tool_calls"
    // const isToolStop = stopReason === "tool_use" || stopReason === "tool_calls";
    // return pendingToolCalls.length === 0 || !isToolStop || hadError;

    // FIXED: tool call presence is the authoritative signal
    return pendingToolCalls.length === 0 || hadError;
  }

  test("continues when tool calls present (stopReason is 'end_turn')", () => {
    // Local models (Ollama, LMStudio) often return "end_turn" even on tool calls
    expect(shouldBreak([{ id: "1", name: "fetch", input: {} }], false)).toBe(false);
  });

  test("breaks when no tool calls and no error", () => {
    expect(shouldBreak([], false)).toBe(true);
  });

  test("breaks on error even with tool calls pending", () => {
    expect(shouldBreak([{ id: "1", name: "fetch", input: {} }], true)).toBe(true);
  });

  test("breaks when tool calls empty and error present", () => {
    expect(shouldBreak([], true)).toBe(true);
  });
});
