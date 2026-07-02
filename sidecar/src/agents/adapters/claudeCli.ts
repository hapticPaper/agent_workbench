/**
 * ClaudeCliAdapter — runs prompts through the local `claude` CLI so users
 * with a Claude Max subscription spend subscription quota instead of API
 * tokens. Spawns `claude -p --output-format stream-json --verbose` and
 * translates the NDJSON event stream into AdapterEvents.
 *
 * The CLI controls its own tools, MCP servers, and permission allowlists
 * (from ~/.claude/settings.json). The workbench's MCP servers, tools,
 * temperature, maxTokens, apiKey, and baseUrl are intentionally ignored.
 */

import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join, delimiter } from "node:path";
import type {
  AgentAdapter,
  AdapterRunOptions,
  AdapterInfo,
  AdapterModelInfo,
  AdapterEvent,
} from "../adapter";

const NOT_INSTALLED_ID = "__not_installed__";

const MODEL_ALIASES: AdapterModelInfo[] = [
  { id: "default", name: "Default (CLI choice)", contextWindow: 0, costPerInputToken: 0, costPerOutputToken: 0 },
  { id: "sonnet", name: "Sonnet (latest)", contextWindow: 0, costPerInputToken: 0, costPerOutputToken: 0 },
  { id: "opus", name: "Opus (latest)", contextWindow: 0, costPerInputToken: 0, costPerOutputToken: 0 },
  { id: "haiku", name: "Haiku (latest)", contextWindow: 0, costPerInputToken: 0, costPerOutputToken: 0 },
];

const NOT_INSTALLED_MODEL: AdapterModelInfo = {
  id: NOT_INSTALLED_ID,
  name: "Claude CLI not found — install from claude.com/code",
  contextWindow: 0,
  costPerInputToken: 0,
  costPerOutputToken: 0,
};

export class ClaudeCliAdapter implements AgentAdapter {
  info: AdapterInfo = {
    id: "claude-cli",
    name: "Claude CLI (Max subscription)",
    requiresApiKey: false,
    models: [],
  };

  async listModels(): Promise<AdapterModelInfo[]> {
    const installed = await isCliInstalled();
    return installed ? MODEL_ALIASES : [NOT_INSTALLED_MODEL];
  }

  async *run(options: AdapterRunOptions): AsyncGenerator<AdapterEvent> {
    if (options.model === NOT_INSTALLED_ID) {
      yield { type: "error", content: "Claude CLI is not installed. Install from claude.com/code." };
      return;
    }

    let promptDir: string | undefined;
    let promptFile: string | undefined;
    if (options.systemPrompt) {
      promptDir = await mkdtemp(join(tmpdir(), "workbench-claude-cli-"));
      promptFile = join(promptDir, "system-prompt.txt");
      await writeFile(promptFile, options.systemPrompt, "utf8");
    }

    const args = [
      "-p",
      "--output-format", "stream-json",
      "--verbose",
      // bypassPermissions auto-accepts all tool use so the sidecar run
      // never stalls on an interactive prompt. The CLI still records any
      // tool the model tried in the stream, so the trace is complete.
      "--permission-mode", "bypassPermissions",
    ];
    if (options.model && options.model !== "default") {
      args.push("--model", options.model);
    }
    if (promptFile) {
      args.push("--append-system-prompt-file", promptFile);
    }

    // The user prompt is the first user message. The runner only ever puts
    // one user message in for the first turn; CLI handles everything else.
    const userPrompt = options.messages.find((m) => m.role === "user")?.content ?? "";
    args.push(userPrompt);

    const claudeBin = await findClaudeBinary();
    if (!claudeBin) {
      yield { type: "error", content: "Claude CLI not found on PATH or in common install locations." };
      return;
    }

    const child = Bun.spawn([claudeBin, ...args], {
      stdout: "pipe",
      stderr: "pipe",
      stdin: "ignore",
    });

    const onAbort = () => {
      try { child.kill("SIGTERM"); } catch { /* already dead */ }
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });

    let sawResult = false;
    let stderrBuf = "";

    // Drain stderr in parallel; preserve a tail for error reporting.
    const stderrDrain = (async () => {
      const reader = child.stderr.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        stderrBuf += decoder.decode(value, { stream: true });
        if (stderrBuf.length > 4000) stderrBuf = stderrBuf.slice(-4000);
      }
    })();

    try {
      for await (const event of parseNdjsonStream(child.stdout)) {
        for (const out of translate(event)) {
          if (out.type === "done") sawResult = true;
          yield out;
        }
      }

      const exitCode = await child.exited;
      await stderrDrain.catch(() => { /* drain errors are non-fatal */ });

      if (!sawResult) {
        if (options.signal?.aborted) {
          yield { type: "error", content: "Run aborted by user" };
        } else {
          const tail = stderrBuf.trim().slice(-500) || `claude exited with code ${exitCode}`;
          yield { type: "error", content: tail };
        }
      }
    } catch (err) {
      if (options.signal?.aborted) {
        yield { type: "error", content: "Run aborted by user" };
      } else {
        yield { type: "error", content: err instanceof Error ? err.message : "Unknown error" };
      }
    } finally {
      options.signal?.removeEventListener("abort", onAbort);
      try { child.kill("SIGTERM"); } catch { /* ignore */ }
      if (promptDir) {
        await rm(promptDir, { recursive: true, force: true }).catch(() => { /* ignore */ });
      }
    }
  }
}

// ── CLI detection ───────────────────────────────────────────────────

/**
 * Executable name candidates for the `claude` CLI. On Windows the CLI is
 * installed as a `.exe` (native installer) or a `.cmd`/`.bat` shim (npm);
 * `.exe` is listed first because it spawns without a shell. On Unix it is a
 * plain `claude` binary. Exported for tests.
 */
export function claudeBinaryNames(platform: string = process.platform): string[] {
  return platform === "win32"
    ? ["claude.exe", "claude.cmd", "claude.bat", "claude"]
    : ["claude"];
}

/**
 * Well-known install directories to probe when the CLI is not resolvable via
 * PATH. GUI apps — notably macOS — inherit a stripped PATH, so PATH alone is
 * unreliable. Exported for tests.
 */
export function claudeFallbackDirs(
  platform: string = process.platform,
  home: string = homedir(),
  env: Record<string, string | undefined> = process.env,
): string[] {
  const dirs = [
    join(home, ".local", "bin"),
    join(home, ".claude", "local"),
    join(home, ".bun", "bin"),
    join(home, ".npm-global", "bin"),
    join(home, ".volta", "bin"),
  ];
  if (platform === "win32") {
    if (env.APPDATA) dirs.push(join(env.APPDATA, "npm"));
    if (env.LOCALAPPDATA) dirs.push(join(env.LOCALAPPDATA, "Programs", "claude"));
  } else {
    dirs.push("/opt/homebrew/bin", "/usr/local/bin", "/usr/bin");
  }
  return dirs;
}

/**
 * Resolve the absolute path to the `claude` binary. Prefers `Bun.which`,
 * which honours the platform's PATH rules (the `;`/`:` delimiter and
 * `PATHEXT` on Windows). Falls back to a manual scan of PATH plus well-known
 * install locations for GUI launches that inherit a stripped PATH. Result is
 * cached for the lifetime of the process.
 */
let cachedClaudePath: string | null | undefined;
async function findClaudeBinary(): Promise<string | null> {
  if (cachedClaudePath !== undefined) return cachedClaudePath;

  const viaWhich = Bun.which("claude");
  if (viaWhich && existsSync(viaWhich)) {
    cachedClaudePath = viaWhich;
    return viaWhich;
  }

  const pathEntries = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  const names = claudeBinaryNames();
  for (const dir of [...pathEntries, ...claudeFallbackDirs()]) {
    for (const name of names) {
      const candidate = join(dir, name);
      if (existsSync(candidate)) {
        cachedClaudePath = candidate;
        return candidate;
      }
    }
  }

  cachedClaudePath = null;
  return null;
}

async function isCliInstalled(): Promise<boolean> {
  return (await findClaudeBinary()) !== null;
}

// ── NDJSON parsing ──────────────────────────────────────────────────

/**
 * Parse a ReadableStream of bytes containing newline-delimited JSON.
 * Buffers across chunk boundaries — chunks do not respect line endings.
 */
export async function* parseNdjsonStream(
  stream: ReadableStream<Uint8Array>,
): AsyncGenerator<unknown> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buf = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });

      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        try {
          yield JSON.parse(line);
        } catch {
          // Malformed JSON line — skip, but log to stderr for debugging
          console.error(`[claudeCli] Failed to parse stream-json line: ${line.slice(0, 200)}`);
        }
      }
    }
    // Flush any final line without trailing newline
    const tail = buf.trim();
    if (tail) {
      try { yield JSON.parse(tail); }
      catch { console.error(`[claudeCli] Failed to parse final line: ${tail.slice(0, 200)}`); }
    }
  } finally {
    reader.releaseLock();
  }
}

// ── Event translation ───────────────────────────────────────────────

interface CliContentBlock {
  type: string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  content?: unknown;
}

interface CliMessageEvent {
  type: "assistant" | "user";
  message?: { content?: CliContentBlock[] };
}

interface CliResultEvent {
  type: "result";
  total_cost_usd?: number;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  };
  permission_denials?: Array<{ tool_name?: string; tool_input?: unknown; tool_use_id?: string }>;
  stop_reason?: string;
}

/**
 * Translate one CLI stream-json event into zero or more AdapterEvents.
 * Exported for tests.
 */
export function translate(rawEvent: unknown): AdapterEvent[] {
  if (!rawEvent || typeof rawEvent !== "object") return [];
  const event = rawEvent as { type?: string };

  if (event.type === "assistant" || event.type === "user") {
    const msg = (event as CliMessageEvent).message;
    if (!msg?.content) return [];
    const out: AdapterEvent[] = [];
    for (const block of msg.content) {
      switch (block.type) {
        case "text":
          if (block.text) out.push({ type: "text", content: block.text });
          break;
        case "thinking":
          if (block.thinking) out.push({ type: "text", content: block.thinking, reasoning: true });
          break;
        case "tool_use":
          out.push({
            type: "tool_call_observed",
            toolCallId: block.id ?? crypto.randomUUID(),
            toolName: block.name ?? "unknown",
            toolInput: block.input ?? {},
          });
          break;
        case "tool_result": {
          const content = typeof block.content === "string"
            ? block.content
            : JSON.stringify(block.content ?? "");
          out.push({
            type: "tool_result",
            content,
            toolCallId: block.tool_use_id ?? "",
          });
          break;
        }
      }
    }
    return out;
  }

  if (event.type === "result") {
    const r = event as CliResultEvent;
    const stats = {
      inputTokens: r.usage?.input_tokens ?? 0,
      outputTokens: r.usage?.output_tokens ?? 0,
      costUsd: r.total_cost_usd ?? 0,
      permissionDenials: r.permission_denials ?? [],
      stopReason: r.stop_reason,
    };
    return [{ type: "done", content: JSON.stringify(stats) }];
  }

  // Other event types (system/init, hook_*, rate_limit_event) intentionally ignored
  return [];
}
