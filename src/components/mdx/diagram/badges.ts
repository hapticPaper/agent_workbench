/** Badge preset definitions and parser. */

export interface BadgeInfo {
  color: string;
  bg: string;
}

const BADGE_PRESETS: Record<string, BadgeInfo> = {
  active:     { color: "#10b981", bg: "rgba(16, 185, 129, 0.15)" },
  inactive:   { color: "#64748b", bg: "rgba(100, 116, 139, 0.15)" },
  required:   { color: "#ef4444", bg: "rgba(239, 68, 68, 0.15)" },
  optional:   { color: "#64748b", bg: "rgba(100, 116, 139, 0.15)" },
  warning:    { color: "#f59e0b", bg: "rgba(245, 158, 11, 0.15)" },
  new:        { color: "#3b82f6", bg: "rgba(59, 130, 246, 0.15)" },
  deprecated: { color: "#f97316", bg: "rgba(249, 115, 22, 0.15)" },
};

export interface ParsedValue {
  text: string;
  badge: { label: string; info: BadgeInfo } | null;
}

/**
 * Parse an attribute value for badge presets.
 * Last whitespace-separated token starting with # is checked against known presets.
 * e.g. "running #active" → { text: "running", badge: { label: "active", ... } }
 * Unrecognized presets are left as part of the text.
 */
export function parseValue(raw: string): ParsedValue {
  const trimmed = raw.trim();
  const lastSpace = trimmed.lastIndexOf(" ");
  if (lastSpace === -1) {
    // Single token — check if it's a preset itself
    if (trimmed.startsWith("#")) {
      const key = trimmed.slice(1);
      const info = BADGE_PRESETS[key];
      if (info) return { text: "", badge: { label: key, info } };
    }
    return { text: trimmed, badge: null };
  }

  const lastToken = trimmed.slice(lastSpace + 1);
  if (!lastToken.startsWith("#")) return { text: trimmed, badge: null };

  const key = lastToken.slice(1);
  const info = BADGE_PRESETS[key];
  if (!info) return { text: trimmed, badge: null };

  return {
    text: trimmed.slice(0, lastSpace).trim(),
    badge: { label: key, info },
  };
}
