/**
 * Built-in theme registry. Each entry bundles 0–2 VSCode theme JSONs
 * (light + dark) under a single user-facing identity. Themes are
 * imported directly so they're resolved at build time.
 */
import type { ThemeBundle, VSCodeTheme } from "./types";
import indigoDark from "./themes/indigo-dark.json";
import indigoLight from "./themes/indigo-light.json";
import highContrastDark from "./themes/high-contrast-dark.json";
import highContrastLight from "./themes/high-contrast-light.json";
import atomOneDark from "./themes/atom-one-dark.json";
import atomOneLight from "./themes/atom-one-light.json";
import slackDark from "./themes/slack-dark.json";
import slackLight from "./themes/slack-light.json";

export const BUILTIN_THEMES: ThemeBundle[] = [
  {
    id: "indigo",
    name: "Indigo Night",
    light: indigoLight as VSCodeTheme,
    dark: indigoDark as VSCodeTheme,
  },
  {
    id: "high-contrast",
    name: "High Contrast",
    light: highContrastLight as VSCodeTheme,
    dark: highContrastDark as VSCodeTheme,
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

export const DEFAULT_THEME_ID = "indigo";

export function getThemeBundle(id: string): ThemeBundle | undefined {
  return BUILTIN_THEMES.find((b) => b.id === id);
}
