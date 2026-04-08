/**
 * Awareness tools — gives LLMs time perception and basic key-value storage.
 *
 * These are native MCP tools that run in-process. State is ephemeral
 * (in-memory only, cleared on sidecar restart).
 */

import type { BuiltinToolDef } from "./builtins";

// ── State ────────────────────────────────────────────────────────────

/** Session start time — set on first tool call, reset per sidecar lifetime. */
let sessionStart = Date.now();

/** Key-value store. */
const kvStore = new Map<string, string>();

/** Task start timestamps (epoch ms). */
const taskStarts = new Map<string, number>();

// ── Tools ────────────────────────────────────────────────────────────

export const awarenessBuiltins: BuiltinToolDef[] = [
  // ── Time ─────────────────────────────────────────────────────────

  {
    name: "time_now",
    description:
      "Returns the current wall-clock time as a Unix epoch (seconds) and an ISO-8601 string.",
    inputSchema: {
      type: "object",
      properties: {},
    },
    async handler() {
      const now = Date.now();
      return {
        content: JSON.stringify({
          epoch: Math.floor(now / 1000),
          iso: new Date(now).toISOString(),
        }),
        isError: false,
      };
    },
  },

  {
    name: "session_duration",
    description:
      "Returns how many seconds have elapsed since the session (sidecar process) started. Useful for tracking total wall time.",
    inputSchema: {
      type: "object",
      properties: {},
    },
    async handler() {
      const elapsed = Math.floor((Date.now() - sessionStart) / 1000);
      return {
        content: JSON.stringify({ seconds: elapsed }),
        isError: false,
      };
    },
  },

  // ── Task timing ──────────────────────────────────────────────────

  {
    name: "task_start",
    description:
      "Start a named timer. Call task_duration later with the same label to get elapsed seconds. Calling again with the same label restarts the timer.",
    inputSchema: {
      type: "object",
      properties: {
        label: {
          type: "string",
          description: "A short name for the task being timed.",
        },
      },
      required: ["label"],
    },
    async handler(args) {
      const label = args.label as string;
      taskStarts.set(label, Date.now());
      return {
        content: JSON.stringify({ label, started: true }),
        isError: false,
      };
    },
  },

  {
    name: "task_duration",
    description:
      "Returns how many seconds have elapsed since task_start was called with this label. Returns an error if the task was never started.",
    inputSchema: {
      type: "object",
      properties: {
        label: {
          type: "string",
          description: "The task label passed to task_start.",
        },
      },
      required: ["label"],
    },
    async handler(args) {
      const label = args.label as string;
      const start = taskStarts.get(label);
      if (start === undefined) {
        return {
          content: `No task started with label "${label}". Call task_start first.`,
          isError: true,
        };
      }
      const elapsed = Math.floor((Date.now() - start) / 1000);
      return {
        content: JSON.stringify({ label, seconds: elapsed }),
        isError: false,
      };
    },
  },

  // ── Key-value store ──────────────────────────────────────────────

  {
    name: "kv_set",
    description:
      "Store a value under a key. Both key and value are strings. Overwrites any existing value.",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string", description: "Storage key." },
        value: { type: "string", description: "Value to store." },
      },
      required: ["key", "value"],
    },
    async handler(args) {
      const key = args.key as string;
      const value = args.value as string;
      kvStore.set(key, value);
      return {
        content: JSON.stringify({ key, stored: true }),
        isError: false,
      };
    },
  },

  {
    name: "kv_get",
    description:
      "Retrieve a previously stored value by key. Returns null if the key does not exist.",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string", description: "Storage key." },
      },
      required: ["key"],
    },
    async handler(args) {
      const key = args.key as string;
      const value = kvStore.get(key) ?? null;
      return {
        content: JSON.stringify({ key, value }),
        isError: false,
      };
    },
  },
];
