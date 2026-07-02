/**
 * Applies the active VSCode theme to `:root` as --ui-* variables, and
 * applies the user's content mode preference as a class on the same
 * element (.content-dark switches the --content-* tokens).
 *
 * Holds the resolved theme in context so the Shiki hook (and anything
 * else that needs the raw VSCode JSON) can subscribe.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useAppStore } from "../../stores/useAppStore";
import { vscodeThemeToUiVars } from "./mapping";
import { effectiveMode, resolveTheme } from "./resolve";
import { ThemeContext, type ThemeContextValue } from "./themeContext";
import type { EffectiveMode } from "./types";

/**
 * Hook into prefers-color-scheme. Returns true ↔ dark. Re-renders when
 * the user toggles their OS-level appearance.
 */
function useSystemDark(): boolean {
  const [dark, setDark] = useState(() => {
    if (typeof window === "undefined") return true;
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  });
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setDark(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return dark;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const themeId = useAppStore((s) => s.preferences.uiThemeId);
  const themeMode = useAppStore((s) => s.preferences.uiThemeMode);
  const contentModePref = useAppStore((s) => s.preferences.contentMode);

  // Re-resolve whenever the OS appearance flips and the user is on "system".
  const systemDark = useSystemDark();

  const resolved = useMemo(
    () => resolveTheme(themeId, themeMode),
    // systemDark drives re-resolution when mode === "system"
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [themeId, themeMode, systemDark],
  );

  const contentMode: EffectiveMode = useMemo(
    () => effectiveMode(contentModePref),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [contentModePref, systemDark],
  );

  // Apply --ui-* vars to :root.
  useEffect(() => {
    const vars = vscodeThemeToUiVars(resolved.theme, resolved.mode);
    const root = document.documentElement;
    for (const [k, v] of Object.entries(vars)) {
      root.style.setProperty(k, v);
    }
    root.setAttribute("data-ui-mode", resolved.mode);
  }, [resolved]);

  // Apply content mode class to :root so .content-dark cascades.
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("content-dark", contentMode === "dark");
    root.setAttribute("data-content-mode", contentMode);
  }, [contentMode]);

  const value = useMemo<ThemeContextValue>(
    () => ({ resolved, contentMode }),
    [resolved, contentMode],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}
