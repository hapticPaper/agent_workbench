/**
 * VSCode color-theme JSON shape (what gets shipped in a .vsix theme
 * extension's `themes/*.json`). We only model the fields we read.
 */
export interface VSCodeTheme {
  /** Display name from the JSON ("OneDark", "Slack Theme Aubergine"). */
  name?: string;
  /** "light" | "dark" | "hc-black" | "hc-light" — when present, the
   * source-of-truth for which mode the theme is. Some themes omit this
   * or set it incorrectly (Slack); rely on bundle classification first. */
  type?: string;
  /** Workbench colors keyed like "editor.background". */
  colors?: Record<string, string | undefined>;
  /** TextMate-style scoped token colors used by Shiki for syntax. */
  tokenColors?: Array<{
    name?: string;
    scope?: string | string[];
    settings: {
      foreground?: string;
      background?: string;
      fontStyle?: string;
    };
  }>;
  /** Semantic token colors (TS, Rust, etc.). Shiki reads these too. */
  semanticHighlighting?: boolean;
  semanticTokenColors?: Record<
    string,
    string | { foreground?: string; fontStyle?: string }
  >;
}

/**
 * A single user-pickable theme entry. Bundles can ship a light variant,
 * a dark variant, or both — the resolver picks based on the user's
 * mode preference (or system pref when "system").
 */
export interface ThemeBundle {
  id: string;
  name: string;
  light?: VSCodeTheme;
  dark?: VSCodeTheme;
}

export type ThemeMode = "light" | "dark" | "system";

/** Effective resolution after collapsing "system" to a concrete mode. */
export type EffectiveMode = "light" | "dark";

export interface ResolvedTheme {
  bundleId: string;
  mode: EffectiveMode;
  theme: VSCodeTheme;
}
