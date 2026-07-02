/**
 * Built-in theme registry. Each entry bundles 0–2 VSCode theme JSONs
 * (light + dark) under a single user-facing identity. Themes are
 * imported directly so they're resolved at build time.
 */
import type { ThemeBundle, VSCodeTheme } from "./types";
import atomOneDark from "./themes/atom-one-dark.json";
import atomOneLight from "./themes/atom-one-light.json";
import slackDark from "./themes/slack-dark.json";
import slackLight from "./themes/slack-light.json";
import workbenchDark from "./themes/workbench-dark.json";

export const BUILTIN_THEMES: ThemeBundle[] = [
  {
    // The original hand-made palette from before the theme system
    // (indigo accent on deep navy) — dark-only by design.
    id: "workbench",
    name: "Workbench Indigo",
    dark: workbenchDark as VSCodeTheme,
  },
  {
    id: "atom-one",
    name: "Atom One",
    light: atomOneLight as VSCodeTheme,
    dark: atomOneDark as VSCodeTheme,
  },
  {
    id: "slack",
    name: "Slack Aubergine",
    light: slackLight as VSCodeTheme,
    dark: slackDark as VSCodeTheme,
  },
];

export const DEFAULT_THEME_ID = "atom-one";

export function getThemeBundle(id: string): ThemeBundle | undefined {
  return BUILTIN_THEMES.find((b) => b.id === id);
}
