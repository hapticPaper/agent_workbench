import { describe, expect, test } from "bun:test";

describe("sidecar test infrastructure", () => {
  test("smoke test passes", () => {
    expect(1 + 1).toBe(2);
  });
});
