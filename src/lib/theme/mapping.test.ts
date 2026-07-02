import { describe, expect, it } from "vitest";
import { vscodeThemeToUiVars } from "./mapping";
import { getThemeBundle } from "./registry";
import type { VSCodeTheme } from "./types";

describe("workbench theme", () => {
  it("is registered as a dark-only bundle", () => {
    const bundle = getThemeBundle("workbench");
    expect(bundle).toBeDefined();
    expect(bundle?.dark).toBeDefined();
    expect(bundle?.light).toBeUndefined();
  });

  // The Workbench Indigo theme exists to reproduce the original
  // hand-made palette (pre-theme-system src/index.css). If the mapping
  // or the theme JSON drifts, these exact values are the contract.
  it("maps to the original manual palette exactly", () => {
    const bundle = getThemeBundle("workbench");
    const vars = vscodeThemeToUiVars(bundle!.dark as VSCodeTheme, "dark");
    expect(vars).toMatchObject({
      "--ui-bg": "#0f0f1a",
      "--ui-bg-elev": "#161625",
      "--ui-bg-elev2": "#1e1e32",
      "--ui-bg-hover": "#252540",
      "--ui-border": "#2a2a45",
      "--ui-border-hover": "#3a3a5a",
      "--ui-fg": "#e8e8f0",
      "--ui-fg-secondary": "#9090a8",
      "--ui-fg-muted": "#606078",
      "--ui-accent": "#6366f1",
      "--ui-accent-hover": "#818cf8",
      "--ui-success": "#22c55e",
      "--ui-warning": "#f59e0b",
      "--ui-error": "#ef4444",
    });
  });

  it("carries token colors for Shiki syntax highlighting", () => {
    const bundle = getThemeBundle("workbench");
    expect(bundle?.dark?.tokenColors?.length).toBeGreaterThan(20);
  });
});
