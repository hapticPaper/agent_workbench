/**
 * Map a VSCode theme's `colors` dictionary onto our --ui-* token set.
 *
 * The mapping is mechanical: for each --ui-* var, try a prioritized
 * list of VSCode keys, then fall back to a derived value (mixing fg
 * into bg) when nothing matched. Themes vary in how complete their
 * `colors` map is, so missing keys are the rule, not the exception.
 */
import type { EffectiveMode, VSCodeTheme } from "./types";

/** Pull the first defined value across a list of keys. */
function pick(
  colors: Record<string, string | undefined>,
  keys: readonly string[],
): string | undefined {
  for (const k of keys) {
    const v = colors[k];
    if (v && v.trim()) return v.trim();
  }
  return undefined;
}

/**
 * Parse a hex colour string (#RGB, #RGBA, #RRGGBB, #RRGGBBAA) into
 * normalized [r, g, b, a] (0–255). Returns null on unrecognized input.
 */
function parseHex(input: string): [number, number, number, number] | null {
  let s = input.trim();
  if (!s.startsWith("#")) return null;
  s = s.slice(1);
  if (s.length === 3) s = s.split("").map((c) => c + c).join("") + "ff";
  else if (s.length === 4) s = s.split("").map((c) => c + c).join("");
  else if (s.length === 6) s = s + "ff";
  else if (s.length !== 8) return null;
  const num = parseInt(s, 16);
  if (Number.isNaN(num)) return null;
  return [
    (num >> 24) & 0xff,
    (num >> 16) & 0xff,
    (num >> 8) & 0xff,
    num & 0xff,
  ];
}

function toHex([r, g, b, a]: [number, number, number, number]): string {
  const toByte = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, "0");
  const base = `#${toByte(r)}${toByte(g)}${toByte(b)}`;
  return a >= 255 ? base : `${base}${toByte(a)}`;
}

/** Linear interpolation between two colors. t=0 → a, t=1 → b. */
function mix(a: string, b: string, t: number): string {
  const ra = parseHex(a);
  const rb = parseHex(b);
  if (!ra || !rb) return a;
  return toHex([
    ra[0] + (rb[0] - ra[0]) * t,
    ra[1] + (rb[1] - ra[1]) * t,
    ra[2] + (rb[2] - ra[2]) * t,
    ra[3] + (rb[3] - ra[3]) * t,
  ]);
}

/** Strip alpha from a colour — UI tokens shouldn't be translucent. */
function opaque(c: string | undefined): string | undefined {
  if (!c) return undefined;
  const parsed = parseHex(c);
  if (!parsed) return c;
  return toHex([parsed[0], parsed[1], parsed[2], 255]);
}

/**
 * Mode-aware fallbacks for the rare case a theme provides almost nothing
 * (Slack's "light" variant only sets a handful of `colors`). Keeps the
 * UI legible no matter what the theme omits.
 */
const FALLBACK: Record<EffectiveMode, Record<string, string>> = {
  light: {
    "--ui-bg": "#ffffff",
    "--ui-bg-elev": "#f5f5f7",
    "--ui-bg-elev2": "#ebebef",
    "--ui-bg-hover": "#e6e6ea",
    "--ui-border": "#d0d7de",
    "--ui-border-hover": "#a8b2bd",
    "--ui-fg": "#1f2328",
    "--ui-fg-secondary": "#4a5159",
    "--ui-fg-muted": "#6e7781",
    "--ui-accent": "#0969da",
    "--ui-accent-hover": "#0860c8",
    "--ui-success": "#1a7f37",
    "--ui-warning": "#9a6700",
    "--ui-error": "#cf222e",
  },
  dark: {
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
  },
};

/**
 * Compute a complete --ui-* variable map from a VSCode theme's `colors`
 * dictionary. Caller applies the result to `:root` (or wherever).
 */
export function vscodeThemeToUiVars(
  theme: VSCodeTheme,
  mode: EffectiveMode,
): Record<string, string> {
  const colors = theme.colors ?? {};
  const fb = FALLBACK[mode];

  const bg = opaque(pick(colors, ["editor.background"])) ?? fb["--ui-bg"];
  const fg = opaque(pick(colors, ["editor.foreground"])) ?? fb["--ui-fg"];

  const elev =
    opaque(
      pick(colors, [
        "sideBar.background",
        "panel.background",
        "activityBar.background",
      ]),
    ) ?? mix(bg, fg, mode === "dark" ? 0.04 : 0.04);

  const elev2 =
    opaque(
      pick(colors, [
        "panel.background",
        "tab.inactiveBackground",
        "editorWidget.background",
      ]),
    ) ?? mix(bg, fg, mode === "dark" ? 0.08 : 0.08);

  // Generic hover surface — used by anything that's NOT a list row.
  // Stays opaque so it's predictable on top of other surfaces.
  const hover =
    opaque(
      pick(colors, [
        "toolbar.hoverBackground",
        "editorHoverWidget.background",
      ]),
    ) ?? mix(bg, fg, mode === "dark" ? 0.12 : 0.07);

  // List-row hover/selection overlays. VSCode themes set these
  // explicitly for sidebar-style lists — keep their alpha (themes
  // intentionally use translucent overlays here so the underlying
  // sideBar.background shows through).
  const listHover =
    pick(colors, ["list.hoverBackground"]) ??
    mix(elev, fg, mode === "dark" ? 0.1 : 0.06);

  const listSelected =
    pick(colors, [
      "list.activeSelectionBackground",
      "list.inactiveSelectionBackground",
    ]) ?? mix(elev, fg, mode === "dark" ? 0.18 : 0.1);

  const listSelectedFg =
    opaque(
      pick(colors, [
        "list.activeSelectionForeground",
        "list.inactiveSelectionForeground",
      ]),
    ) ?? fg;

  const border =
    opaque(
      pick(colors, [
        "panel.border",
        "editorGroup.border",
        "sideBar.border",
        "tab.border",
        "contrastBorder",
      ]),
    ) ?? mix(bg, fg, 0.15);

  const borderHover =
    opaque(pick(colors, ["focusBorder", "contrastActiveBorder"])) ??
    mix(bg, fg, 0.3);

  const fgSecondary =
    opaque(pick(colors, ["sideBar.foreground", "tab.activeForeground"])) ??
    mix(bg, fg, 0.7);

  const fgMuted =
    opaque(pick(colors, ["descriptionForeground", "disabledForeground"])) ??
    mix(bg, fg, 0.45);

  // Prefer button.background — themes set it to their brand accent
  // (Slack: red/pink; Atom One: blue). focusBorder is unreliable
  // because some themes (Slack) set it to a chrome color that blends
  // into the sidebar.
  const accent =
    opaque(
      pick(colors, [
        "button.background",
        "activityBarBadge.background",
        "textLink.foreground",
        "progressBar.background",
        "focusBorder",
      ]),
    ) ?? fb["--ui-accent"];

  const accentHover =
    opaque(
      pick(colors, ["button.hoverBackground", "textLink.activeForeground"]),
    ) ?? mix(accent, fg, 0.2);

  const success =
    opaque(
      pick(colors, [
        "gitDecoration.addedResourceForeground",
        "terminal.ansiGreen",
        "charts.green",
      ]),
    ) ?? fb["--ui-success"];

  const warning =
    opaque(
      pick(colors, [
        "editorWarning.foreground",
        "list.warningForeground",
        "terminal.ansiYellow",
        "charts.yellow",
      ]),
    ) ?? fb["--ui-warning"];

  const error =
    opaque(
      pick(colors, [
        "editorError.foreground",
        "list.errorForeground",
        "terminal.ansiRed",
        "errorForeground",
      ]),
    ) ?? fb["--ui-error"];

  return {
    "--ui-bg": bg,
    "--ui-bg-elev": elev,
    "--ui-bg-elev2": elev2,
    "--ui-bg-hover": hover,
    "--ui-border": border,
    "--ui-border-hover": borderHover,
    "--ui-fg": fg,
    "--ui-fg-secondary": fgSecondary,
    "--ui-fg-muted": fgMuted,
    "--ui-accent": accent,
    "--ui-accent-hover": accentHover,
    "--ui-success": success,
    "--ui-warning": warning,
    "--ui-error": error,
    "--ui-list-hover": listHover,
    "--ui-list-selected": listSelected,
    "--ui-list-selected-fg": listSelectedFg,
  };
}
