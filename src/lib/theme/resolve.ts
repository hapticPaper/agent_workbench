/**
 * Resolve a (bundleId, mode) pair to a concrete VSCode theme. Handles
 * "system" mode by reading prefers-color-scheme, and gracefully falls
 * back when a bundle ships only one variant.
 */
import { getThemeBundle, BUILTIN_THEMES } from "./registry";
import type {
  EffectiveMode,
  ResolvedTheme,
  ThemeBundle,
  ThemeMode,
  VSCodeTheme,
} from "./types";

export function systemPrefersDark(): boolean {
  if (typeof window === "undefined") return true;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function effectiveMode(mode: ThemeMode): EffectiveMode {
  if (mode === "system") return systemPrefersDark() ? "dark" : "light";
  return mode;
}

/** Pick the variant matching `mode`, falling back to the other if missing. */
function pickVariant(
  bundle: ThemeBundle,
  mode: EffectiveMode,
): { theme: VSCodeTheme; mode: EffectiveMode } | null {
  const primary = mode === "dark" ? bundle.dark : bundle.light;
  if (primary) return { theme: primary, mode };
  const fallback = mode === "dark" ? bundle.light : bundle.dark;
  if (fallback) return { theme: fallback, mode: mode === "dark" ? "light" : "dark" };
  return null;
}

export function resolveTheme(
  bundleId: string,
  mode: ThemeMode,
): ResolvedTheme {
  const bundle = getThemeBundle(bundleId) ?? BUILTIN_THEMES[0];
  const eff = effectiveMode(mode);
  const picked = pickVariant(bundle, eff) ?? pickVariant(BUILTIN_THEMES[0], eff);
  if (!picked) {
    throw new Error("No themes available — registry is empty");
  }
  return { bundleId: bundle.id, mode: picked.mode, theme: picked.theme };
}
