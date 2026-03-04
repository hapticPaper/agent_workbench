/**
 * Skill & Playbook Parser — detects format and extracts structured data
 * from raw skill/playbook files (claude-code, charlie-labs, openclaw, custom).
 */

import type {
  ParsedSkill,
  SkillFormat,
  ParsedPlaybook,
  PlaybookSection,
} from "../../../shared/types/models";

// ── Skill Parsing ────────────────────────────────────────────────────

/** Detect the format of a skill file from its content. */
export function detectSkillFormat(content: string): SkillFormat {
  const trimmed = content.trim();

  // Claude Code skills: TOML-like frontmatter with ---
  if (trimmed.startsWith("---")) {
    const fmEnd = trimmed.indexOf("---", 3);
    if (fmEnd !== -1) {
      const frontmatter = trimmed.slice(3, fmEnd);
      if (frontmatter.includes("name:") || frontmatter.includes("description:")) {
        return "claude-code";
      }
    }
  }

  // OpenClaw: JSON with "schema" or "openClaw" field
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed.schema || parsed.openClaw || parsed.openclaw) {
        return "openclaw";
      }
    } catch {
      // Not valid JSON
    }
  }

  // Charlie Labs: YAML-like with specific headers
  if (
    trimmed.includes("playbook:") ||
    trimmed.includes("charlie-labs:") ||
    trimmed.includes("agent_config:")
  ) {
    return "charlie-labs";
  }

  return "custom";
}

/** Parse frontmatter (YAML-like key: value pairs between --- delimiters). */
function parseFrontmatter(content: string): {
  metadata: Record<string, string>;
  body: string;
} {
  const trimmed = content.trim();
  if (!trimmed.startsWith("---")) {
    return { metadata: {}, body: content };
  }

  const fmEnd = trimmed.indexOf("---", 3);
  if (fmEnd === -1) {
    return { metadata: {}, body: content };
  }

  const fmBlock = trimmed.slice(3, fmEnd).trim();
  const body = trimmed.slice(fmEnd + 3).trim();
  const metadata: Record<string, string> = {};

  for (const line of fmBlock.split("\n")) {
    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim();
    const value = line.slice(colonIdx + 1).trim();
    if (key) metadata[key] = value;
  }

  return { metadata, body };
}

/** Parse a raw skill file into a ParsedSkill. */
export function parseSkill(
  id: string,
  rawContent: string,
  filename?: string,
): ParsedSkill {
  const format = detectSkillFormat(rawContent);
  const { metadata, body } = parseFrontmatter(rawContent);

  return {
    id,
    name: metadata.name || filename || "Untitled Skill",
    description: metadata.description || "",
    rawContent,
    format,
    metadata: { ...metadata, body },
  };
}

// ── Playbook Parsing ─────────────────────────────────────────────────

const SECTION_TYPES: Record<string, PlaybookSection["type"]> = {
  overview: "overview",
  introduction: "overview",
  about: "overview",
  prerequisites: "prerequisites",
  requirements: "prerequisites",
  setup: "prerequisites",
  steps: "steps",
  instructions: "steps",
  procedure: "steps",
  verification: "verify",
  verify: "verify",
  testing: "verify",
  rollback: "rollback",
  cleanup: "rollback",
  undo: "rollback",
};

function classifySection(heading: string): PlaybookSection["type"] {
  const lower = heading.toLowerCase().trim();
  for (const [keyword, type] of Object.entries(SECTION_TYPES)) {
    if (lower.includes(keyword)) return type;
  }
  return "custom";
}

/** Parse a playbook from markdown content. Splits on ## headings. */
export function parsePlaybook(
  id: string,
  rawContent: string,
  filename?: string,
): ParsedPlaybook {
  const { metadata, body } = parseFrontmatter(rawContent);
  const sections: PlaybookSection[] = [];

  // Split on ## headings
  const parts = body.split(/^##\s+/m);

  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;

    const newlineIdx = trimmed.indexOf("\n");
    if (newlineIdx === -1) {
      sections.push({
        heading: trimmed,
        type: classifySection(trimmed),
        content: "",
      });
    } else {
      const heading = trimmed.slice(0, newlineIdx).trim();
      const content = trimmed.slice(newlineIdx + 1).trim();
      sections.push({
        heading,
        type: classifySection(heading),
        content,
      });
    }
  }

  const format = rawContent.includes("charlie-labs") ? "charlie-labs" as const : "custom" as const;

  return {
    id,
    name: metadata.name || filename || "Untitled Playbook",
    description: metadata.description || "",
    rawContent,
    format,
    sections,
  };
}
