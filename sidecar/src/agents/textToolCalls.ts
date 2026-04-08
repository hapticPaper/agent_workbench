/**
 * Declarative patterns for extracting tool calls from model text output.
 *
 * Models don't always use the structured tool_calls wire format —
 * especially local/thinking models that may embed calls as XML or JSON
 * in their text response. Each pattern here is self-contained: it knows
 * how to detect and parse one format.
 *
 * To add support for a new format, append a TextToolCallPattern to the
 * TEXT_TOOL_CALL_PATTERNS array. The runner applies them all as a
 * fallback when no structured tool calls are received.
 */

export interface ExtractedCall {
  name: string;
  input: Record<string, unknown>;
}

export interface TextToolCallPattern {
  /** Short name for logging. */
  id: string;
  /** Extract zero or more tool calls from raw text. */
  extract(text: string): ExtractedCall[];
}

// ── Pattern: XML <tool_call> tags ────────────────────────────────────
//
// Used by Qwen 3.5 and other models trained on ChatML-style tool calling.
//
// <tool_call>
// <function=browser_click>
// <parameter=ref>e53</parameter>
// </function>
// </tool_call>

const xmlToolCallPattern: TextToolCallPattern = {
  id: "xml-tool-call",

  extract(text: string): ExtractedCall[] {
    const calls: ExtractedCall[] = [];
    const re = /<tool_call>([\s\S]*?)<\/tool_call>/gi;
    let match: RegExpExecArray | null;

    while ((match = re.exec(text)) !== null) {
      const body = match[1].trim();

      const fnMatch = body.match(/<function=([^>]+)>([\s\S]*?)<\/function>/i);
      if (!fnMatch) continue;

      const name = fnMatch[1].trim();
      const paramsBlock = fnMatch[2];
      const params: Record<string, unknown> = {};

      const paramRe = /<parameter=([^>]+)>([\s\S]*?)<\/parameter>/gi;
      let pm: RegExpExecArray | null;
      while ((pm = paramRe.exec(paramsBlock)) !== null) {
        const key = pm[1].trim();
        const value = pm[2].trim();
        try {
          params[key] = JSON.parse(value);
        } catch {
          params[key] = value;
        }
      }

      calls.push({ name, input: params });
    }

    return calls;
  },
};

// ── Pattern: JSON <tool_call> tags ───────────────────────────────────
//
// Some models wrap a JSON object in <tool_call> tags:
//
// <tool_call>
// {"name": "fetch", "arguments": {"url": "https://..."}}
// </tool_call>

const jsonToolCallPattern: TextToolCallPattern = {
  id: "json-tool-call",

  extract(text: string): ExtractedCall[] {
    const calls: ExtractedCall[] = [];
    const re = /<tool_call>([\s\S]*?)<\/tool_call>/gi;
    let match: RegExpExecArray | null;

    while ((match = re.exec(text)) !== null) {
      const body = match[1].trim();

      // Skip if it looks like XML (already handled by xml pattern)
      if (body.startsWith("<")) continue;

      try {
        const parsed = JSON.parse(body);
        if (parsed.name) {
          calls.push({
            name: parsed.name,
            input: parsed.arguments ?? parsed.input ?? parsed.parameters ?? {},
          });
        }
      } catch {
        // Not valid JSON
      }
    }

    return calls;
  },
};

// ── Pattern: bare JSON function calls ────────────────────────────────
//
// Models that don't use any wrapper, just emit raw JSON:
//
// {"function": "fetch", "arguments": {"url": "..."}}
//
// We look for JSON objects on their own line that have a function/name key.

const bareJsonPattern: TextToolCallPattern = {
  id: "bare-json",

  extract(text: string): ExtractedCall[] {
    const calls: ExtractedCall[] = [];

    // Match JSON objects that appear on their own line(s)
    const re = /^\s*(\{[\s\S]*?\})\s*$/gm;
    let match: RegExpExecArray | null;

    while ((match = re.exec(text)) !== null) {
      try {
        const parsed = JSON.parse(match[1]);
        const name = parsed.function ?? parsed.name ?? parsed.tool;
        if (name && typeof name === "string") {
          calls.push({
            name,
            input: parsed.arguments ?? parsed.input ?? parsed.parameters ?? {},
          });
        }
      } catch {
        // Not valid JSON
      }
    }

    return calls;
  },
};

// ── Ordered pattern list ─────────────────────────────────────────────
//
// Patterns are tried in order. More specific patterns first so they
// claim matches before looser patterns can misfire.

export const TEXT_TOOL_CALL_PATTERNS: TextToolCallPattern[] = [
  xmlToolCallPattern,
  jsonToolCallPattern,
  bareJsonPattern,
];
