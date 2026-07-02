/**
 * Theme context handle. Split from ThemeProvider.tsx so React Fast
 * Refresh can hot-update the provider without losing component state
 * (the `react-refresh/only-export-components` rule wants components
 * and hooks/context in separate files).
 */
import { createContext, useContext } from "react";
import type { EffectiveMode, ResolvedTheme } from "./types";

export interface ThemeContextValue {
  resolved: ResolvedTheme;
  contentMode: EffectiveMode;
}

export const ThemeContext = createContext<ThemeContextValue | null>(null);

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside <ThemeProvider>");
  return ctx;
}
