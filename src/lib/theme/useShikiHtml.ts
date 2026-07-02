/**
 * Hook that highlights a code string with Shiki, using the active
 * VSCode theme. Re-runs when either the code or the theme changes.
 *
 * Shiki accepts VSCode theme JSON objects directly via the `theme`
 * option, so the same JSON that drives our --ui-* mapping also drives
 * code-block syntax — that's the "loose connection" between the two
 * namespaces.
 */
import { useEffect, useState } from "react";
import { codeToHtml } from "shiki";
import DOMPurify from "dompurify";
import { useTheme } from "./themeContext";

interface ShikiState {
  html: string | null;
}

export function useShikiHtml(code: string, lang: string): ShikiState {
  const { resolved } = useTheme();
  const [state, setState] = useState<ShikiState>({ html: null });

  useEffect(() => {
    let cancelled = false;
    codeToHtml(code, {
      lang: lang || "text",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      theme: resolved.theme as any,
    })
      .then((html) => {
        if (cancelled) return;
        setState({ html: DOMPurify.sanitize(html) });
      })
      .catch(() => {
        // Unsupported language or theme; render as plain text.
        if (cancelled) return;
        setState({ html: null });
      });
    return () => {
      cancelled = true;
    };
    // resolved.theme reference changes when bundle/mode changes
  }, [code, lang, resolved.theme]);

  return state;
}
