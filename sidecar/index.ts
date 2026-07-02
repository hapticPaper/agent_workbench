/**
 * Agent Workbench Sidecar — entry point.
 * Communicates with the Tauri frontend via JSON-RPC over stdin/stdout.
 */

import { startRpcServer, emitEvent } from "./src/rpc";
import { registerBuiltinAdapters, listAdapters, getAdapter } from "./src/agents/registry";
import { startRun, continueRun, abortRun, isRunActive, resolveEscalation, patchActiveRun } from "./src/agents/runner";
import type { StartRunParams } from "./src/agents/runner";
import { buildFileTree, readFileContent, writeFileContent, createFile, createDirectory, pathExists } from "./src/storage/files";
import { saveRun, loadRun, listRuns as listSavedRuns, deleteRun, updateRunMeta } from "./src/storage/runs";
import { parseSkill, parsePlaybook, detectSkillFormat } from "./src/skills/parser";
import { computeDiff, compareRunOutputs } from "./src/comparison/diff";
import { computeComparisonMetrics } from "./src/comparison/metrics";
import { evaluate as ruleEvaluate, DEFAULT_RULES as guardianRules } from "./src/guardian/monitor";
import { evaluateWithLlm, evaluateWithQuorum } from "./src/guardian/quorum";
import type { GuardianLlmConfig } from "./src/guardian/quorum";
import type { ActionEvent } from "./src/guardian/monitor";
import {
  createWorkspace,
  listWorkspaces as listSavedWorkspaces,
  loadWorkspace,
  updateWorkspace,
  deleteWorkspace,
  seedStarterSkills,
  EMBEDDED_SKILLS,
} from "./src/storage/workspaces";
import type { AgentRun, Workspace, WorkspaceSettings } from "../shared/types/models";
import { mcpManager } from "./src/mcp/client";
import { fetchBuiltins, filesystemBuiltins } from "./src/mcp/builtins";
import { awarenessBuiltins } from "./src/mcp/awareness";
import { getRunChanges, applyRunChanges } from "./src/storage/runWorkspace";
import type { McpServerConfig } from "../shared/types/models";

const VERSION = "0.1.0";

// Log to stderr so it doesn't interfere with the JSON-RPC protocol on stdout
function log(...args: unknown[]): void {
  console.error("[sidecar]", ...args);
}

// Register all built-in adapters
registerBuiltinAdapters();
log("Registered adapters:", listAdapters().map((a) => a.id).join(", "));

// Register native (in-process) MCP tool servers — no subprocesses required
mcpManager.registerNative("fetch", fetchBuiltins);
mcpManager.registerNative("filesystem", filesystemBuiltins);
mcpManager.registerNative("awareness", awarenessBuiltins);
log("Registered native MCP servers: fetch, filesystem, awareness");

// Playwright MCP — registered as a known server but only connected on-demand.
// The runner connects it when a run has "playwright" in its enabledServers.
//
// It must run as a subprocess under NODE: playwright's browser transport is a
// CDP websocket, and the ws client bundled inside playwright-core fails its
// handshake under bun (verified against bun 1.3 / playwright 1.59-alpha), so
// neither in-process nor a bun subprocess works.
import { existsSync } from "node:fs";
import { dirname as pathDirname, join as pathJoin } from "node:path";

/**
 * Locate @playwright/mcp's CLI entry. Module resolution covers every dev
 * install layout (bun isolated stores, hoisted, npm). It throws inside the
 * compiled sidecar (import.meta.dir is a bunfs virtual path), so fall back
 * to filesystem candidates relative to the cwd the app launches us with.
 */
function resolvePlaywrightMcpCli(): string | null {
  try {
    const pkg = Bun.resolveSync("@playwright/mcp/package.json", import.meta.dir);
    return pathJoin(pathDirname(pkg), "cli.js");
  } catch {
    // Compiled binary, or the package isn't installed.
  }
  const candidates = [
    pathJoin(process.cwd(), "sidecar", "node_modules", "@playwright", "mcp", "cli.js"),
    pathJoin(process.cwd(), "node_modules", "@playwright", "mcp", "cli.js"),
    pathJoin(pathDirname(process.execPath), "node_modules", "@playwright", "mcp", "cli.js"),
  ];
  return candidates.find((c) => existsSync(c)) ?? null;
}

/**
 * Find a node binary to run the CLI with. Explicit lookup instead of relying
 * on the `#!/usr/bin/env node` shebang: GUI-launched apps get a minimal PATH
 * that usually lacks node, which made playwright silently fail to connect.
 */
function resolveNodeBinary(): string | null {
  const fromPath = Bun.which("node");
  if (fromPath) return fromPath;
  const candidates = [
    "/opt/homebrew/bin/node",
    "/usr/local/bin/node",
    "/usr/bin/node",
  ];
  const found = candidates.find((c) => existsSync(c));
  if (found) return found;
  // Version managers (GUI apps don't inherit the shell PATH they set up).
  try {
    const { readdirSync } = require("node:fs") as typeof import("node:fs");
    const { homedir } = require("node:os") as typeof import("node:os");
    const nvmDir = pathJoin(homedir(), ".nvm", "versions", "node");
    const versions = readdirSync(nvmDir).sort((a, b) =>
      b.localeCompare(a, undefined, { numeric: true }),
    );
    for (const v of versions) {
      const p = pathJoin(nvmDir, v, "bin", "node");
      if (existsSync(p)) return p;
    }
  } catch {
    // No nvm — fall through.
  }
  return null;
}

const playwrightCli = resolvePlaywrightMcpCli();
const nodeBinary = resolveNodeBinary();
if (!playwrightCli || !nodeBinary) {
  log(
    "Playwright MCP unavailable:",
    !playwrightCli
      ? "@playwright/mcp not found (run `bun install`)"
      : "node binary not found (playwright requires node; bun's websocket stack can't drive Chrome's CDP endpoint)",
  );
}

export const BUILTIN_MCP_SERVERS: Record<string, McpServerConfig> =
  playwrightCli && nodeBinary
    ? {
        playwright: {
          command: nodeBinary,
          args: [playwrightCli],
          env: {},
          enabled: true,
        },
      }
    : {};
if (playwrightCli && nodeBinary) {
  log(`Registered builtin MCP server: playwright (${nodeBinary} ${playwrightCli})`);
}

async function handleRpc(
  method: string,
  params: unknown,
): Promise<unknown> {
  switch (method) {
    case "ping":
      return {
        pong: true,
        timestamp: new Date().toISOString(),
        version: VERSION,
      };

    // ── Agent adapters ─────────────────────────────────────────────

    case "listAdapters":
      return listAdapters();

    case "listModels": {
      const { providerId, baseUrl, apiKey } = params as {
        providerId: string;
        baseUrl?: string;
        apiKey?: string;
      };
      if (!providerId) throw new Error("listModels requires providerId");
      const adapter = getAdapter(providerId);
      if (!adapter) throw new Error(`Unknown provider: ${providerId}`);
      if ("listModels" in adapter && typeof adapter.listModels === "function") {
        return await adapter.listModels(baseUrl, apiKey);
      }
      return adapter.info.models;
    }

    case "startRun": {
      const p = params as StartRunParams;
      if (!p?.config) {
        throw new Error("startRun requires config");
      }
      log(`Starting run: provider=${p.config.providerId} model=${p.config.modelId}`);
      const run = await startRun(p);
      return run;
    }

    case "continueRun": {
      const { runId, prompt, apiKey } = params as {
        runId: string;
        prompt: string;
        apiKey?: string;
      };
      if (!runId || !prompt) throw new Error("continueRun requires runId and prompt");
      log(`Continuing run: ${runId}`);
      return await continueRun({ runId, prompt, apiKey });
    }

    case "abortRun": {
      const { runId } = params as { runId: string };
      if (!runId) throw new Error("abortRun requires runId");
      const aborted = abortRun(runId);
      return { aborted };
    }

    case "isRunActive": {
      const { runId } = params as { runId: string };
      return { active: isRunActive(runId) };
    }

    case "resolveEscalation": {
      const { runId, toolCallId, approved } = params as {
        runId: string;
        toolCallId: string;
        approved: boolean;
      };
      if (!runId || !toolCallId) throw new Error("resolveEscalation requires runId and toolCallId");
      const resolved = resolveEscalation(runId, toolCallId, approved ?? false);
      return { resolved };
    }

    // ── Run workspace (input files + in-place merge) ─────────────

    case "runGetChanges": {
      const { runId } = params as { runId: string };
      if (!runId) throw new Error("runGetChanges requires runId");
      return getRunChanges(runId);
    }

    case "runApplyChanges": {
      const { runId, relativePaths } = params as { runId: string; relativePaths: string[] };
      if (!runId || !Array.isArray(relativePaths)) throw new Error("runApplyChanges requires runId and relativePaths");
      await applyRunChanges(runId, relativePaths);
      return { applied: relativePaths.length };
    }

    case "runListWorkspaceFiles": {
      const { workspacePath } = params as { workspacePath: string };
      if (!workspacePath) throw new Error("runListWorkspaceFiles requires workspacePath");
      return buildFileTree(workspacePath);
    }

    case "runReadWorkspaceFile": {
      const { filePath } = params as { filePath: string };
      if (!filePath) throw new Error("runReadWorkspaceFile requires filePath");
      return { content: await readFileContent(filePath) };
    }

    case "saveOutputFile": {
      const { content, destPath } = params as { content: string; destPath: string };
      if (!content || !destPath) throw new Error("saveOutputFile requires content and destPath");
      const nodePath = await import("node:path");
      const nodeFs = await import("node:fs/promises");
      await nodeFs.mkdir(nodePath.dirname(destPath), { recursive: true });
      await writeFileContent(destPath, content);
      log(`Saved output file to: ${destPath}`);
      return { ok: true, path: destPath };
    }

    // ── File operations ────────────────────────────────────────────

    case "getFileTree": {
      const { path } = params as { path: string };
      if (!path) throw new Error("getFileTree requires path");
      return buildFileTree(path);
    }

    case "readFile": {
      const { path } = params as { path: string };
      if (!path) throw new Error("readFile requires path");
      return { content: await readFileContent(path) };
    }

    case "writeFile": {
      const { path, content } = params as { path: string; content: string };
      if (!path) throw new Error("writeFile requires path");
      await writeFileContent(path, content);
      return { ok: true };
    }

    case "createFile": {
      const { path } = params as { path: string };
      if (!path) throw new Error("createFile requires path");
      if (await pathExists(path)) throw new Error(`File already exists: ${path}`);
      await createFile(path);
      return { ok: true };
    }

    case "createDirectory": {
      const { path } = params as { path: string };
      if (!path) throw new Error("createDirectory requires path");
      if (await pathExists(path)) throw new Error(`Directory already exists: ${path}`);
      await createDirectory(path);
      return { ok: true };
    }

    // ── Skill / playbook parsing ───────────────────────────────────

    case "parseSkill": {
      const { id, content, filename } = params as {
        id: string;
        content: string;
        filename?: string;
      };
      return parseSkill(id, content, filename);
    }

    case "parsePlaybook": {
      const { id, content, filename } = params as {
        id: string;
        content: string;
        filename?: string;
      };
      return parsePlaybook(id, content, filename);
    }

    case "detectFormat": {
      const { content } = params as { content: string };
      return { format: detectSkillFormat(content) };
    }

    // ── Run persistence ─────────────────────────────────────────────

    case "saveRun": {
      const run = params as AgentRun;
      if (!run?.id) throw new Error("saveRun requires a run object with id");
      await saveRun(run);
      return { ok: true };
    }

    case "loadRun": {
      const { runId } = params as { runId: string };
      if (!runId) throw new Error("loadRun requires runId");
      const run = await loadRun(runId);
      if (!run) throw new Error(`Run not found: ${runId}`);
      return run;
    }

    case "listRuns": {
      const { workspaceId } = (params ?? {}) as { workspaceId?: string };
      return await listSavedRuns(workspaceId);
    }

    case "deleteRun": {
      const { runId } = params as { runId: string };
      if (!runId) throw new Error("deleteRun requires runId");
      return { deleted: await deleteRun(runId) };
    }

    case "updateRunMeta": {
      const { runId, ...updates } = params as {
        runId: string;
        label?: string;
        tags?: string[];
        qualityRating?: number | null;
      };
      if (!runId) throw new Error("updateRunMeta requires runId");
      // If the run is still in flight, patch the in-memory copy so the
      // runner's eventual saveRun(run) doesn't overwrite the edit.
      const patched = patchActiveRun(runId, updates);
      if (patched) return patched;
      const updated = await updateRunMeta(runId, updates);
      if (!updated) throw new Error(`Run not found: ${runId}`);
      return updated;
    }

    // ── Comparison ──────────────────────────────────────────────────

    case "diffOutputs": {
      const { oldText, newText } = params as { oldText: string; newText: string };
      return computeDiff(oldText ?? "", newText ?? "");
    }

    case "compareRuns": {
      const { runIds } = params as { runIds: string[] };
      if (!runIds || runIds.length < 2) {
        throw new Error("compareRuns requires at least 2 runIds");
      }

      // Load all runs
      const runs: AgentRun[] = [];
      for (const id of runIds) {
        const run = await loadRun(id);
        if (!run) throw new Error(`Run not found: ${id}`);
        runs.push(run);
      }

      // Compute diffs and metrics
      const diffs = compareRunOutputs(
        runs.map((r) => ({ id: r.id, output: r.output.raw })),
      );
      const metrics = computeComparisonMetrics(
        runs.map((r) => ({ id: r.id, metrics: r.metrics })),
      );

      return { runs, diffs, metrics };
    }

    // ── Workspaces ─────────────────────────────────────────────────

    case "listWorkspaces":
      return await listSavedWorkspaces();

    case "createWorkspace": {
      const { name, description, rootPath } = params as { name: string; description?: string; rootPath?: string };
      if (!name) throw new Error("createWorkspace requires name");
      const ws = await createWorkspace(name, description, rootPath);
      // Seed starter skill if workspace has a root path
      if (rootPath) {
        await seedStarterSkills(rootPath).catch((err) =>
          log("Failed to seed starter skill:", err),
        );
      }
      return ws;
    }

    case "loadWorkspace": {
      const { workspaceId } = params as { workspaceId: string };
      if (!workspaceId) throw new Error("loadWorkspace requires workspaceId");
      const ws = await loadWorkspace(workspaceId);
      if (!ws) throw new Error(`Workspace not found: ${workspaceId}`);
      // Seed starter skill on load if missing
      if (ws.settings.rootPath) {
        await seedStarterSkills(ws.settings.rootPath).catch((err) =>
          log("Failed to seed starter skill:", err),
        );
      }
      return ws;
    }

    case "updateWorkspace": {
      const { workspaceId, ...updates } = params as {
        workspaceId: string;
        name?: string;
        description?: string;
        settings?: WorkspaceSettings;
      };
      if (!workspaceId) throw new Error("updateWorkspace requires workspaceId");
      const updated = await updateWorkspace(workspaceId, updates);
      if (!updated) throw new Error(`Workspace not found: ${workspaceId}`);
      return updated;
    }

    case "deleteWorkspace": {
      const { workspaceId } = params as { workspaceId: string };
      if (!workspaceId) throw new Error("deleteWorkspace requires workspaceId");
      return { deleted: await deleteWorkspace(workspaceId) };
    }

    case "seedStarterSkills": {
      const { rootPath } = params as { rootPath: string };
      if (!rootPath) throw new Error("seedStarterSkills requires rootPath");
      const seeded = await seedStarterSkills(rootPath);
      return { seeded };
    }

    case "listSkills": {
      const { rootPath } = (params ?? {}) as { rootPath?: string };
      const skills: { id: string; name: string; path: string; content: string; relativePath: string }[] = [];
      const seenIds = new Set<string>();

      // If workspace has a rootPath, scan it for user skills (which override embedded)
      if (rootPath) {
        const nodePath = await import("node:path");

        // Seed embedded skills to disk if the skills dir doesn't exist yet
        const skillsDir = nodePath.join(rootPath, "skills");
        if (!(await pathExists(skillsDir))) {
          await seedStarterSkills(rootPath);
        }

        const tree = await buildFileTree(rootPath);
        const collectSkills = async (nodes: typeof tree) => {
          for (const node of nodes) {
            if (node.type === "directory" && node.children) {
              await collectSkills(node.children);
            } else if (node.type === "file" && (node.name.endsWith(".md") || node.name.endsWith(".mdx"))) {
              const fullPath = nodePath.join(rootPath, node.path);
              const content = await readFileContent(fullPath);
              const parsed = parseSkill(node.name.replace(/\.(md|mdx)$/, ""), content, node.name);
              const id = parsed.id;
              skills.push({
                id,
                name: parsed.name || node.name,
                path: fullPath,
                relativePath: node.path,
                content,
              });
              seenIds.add(id);
            }
          }
        };
        await collectSkills(tree);
      }

      // Always include embedded skills that weren't already found on disk
      for (const [filename, content] of Object.entries(EMBEDDED_SKILLS)) {
        const id = filename.replace(/\.(md|mdx)$/, "");
        if (seenIds.has(id)) continue;
        const parsed = parseSkill(id, content, filename);
        skills.push({
          id,
          name: parsed.name || filename,
          path: `embedded://${filename}`,
          relativePath: filename,
          content,
        });
      }

      return skills;
    }

    // ── Guardian evaluation ──────────────────────────────────────────

    case "guardianListRules":
      return guardianRules;

    case "guardianEvaluateRules": {
      const action = params as ActionEvent;
      if (!action?.description) throw new Error("guardianEvaluateRules requires an action with description");
      return ruleEvaluate(action);
    }

    case "guardianEvaluateLlm": {
      const { action, config } = params as {
        action: ActionEvent;
        config: GuardianLlmConfig;
      };
      if (!action?.description) throw new Error("guardianEvaluateLlm requires action");
      if (!config?.provider || !config?.model) throw new Error("guardianEvaluateLlm requires config with provider and model");
      log(`Guardian LLM eval: provider=${config.provider} model=${config.model} baseUrl=${config.baseUrl}`);
      return await evaluateWithLlm(action, config);
    }

    case "guardianEvaluateQuorum": {
      const { action, config } = params as {
        action: ActionEvent;
        config: GuardianLlmConfig;
      };
      if (!action?.description) throw new Error("guardianEvaluateQuorum requires action");
      if (!config?.provider || !config?.model) throw new Error("guardianEvaluateQuorum requires config");
      log(`Guardian quorum eval: provider=${config.provider} model=${config.model}`);
      const ruleResult = ruleEvaluate(action);
      return await evaluateWithQuorum(action, ruleResult, config);
    }

    // ── MCP servers ──────────────────────────────────────────────

    case "mcpConnect": {
      const { serverId, config: givenConfig } = params as {
        serverId: string;
        config?: McpServerConfig;
      };
      if (!serverId) throw new Error("mcpConnect requires serverId");
      // Builtin servers (playwright) carry their own config — callers may
      // connect them by id alone.
      const config = givenConfig?.command
        ? givenConfig
        : BUILTIN_MCP_SERVERS[serverId];
      if (!config) throw new Error("mcpConnect requires config for non-builtin servers");
      log(`Connecting MCP server: ${serverId} (${config.command} ${config.args.join(" ")})`);
      await mcpManager.connect(serverId, config);
      const tools = mcpManager.listTools([serverId]);
      log(`MCP server ${serverId} connected with ${tools.length} tools`);
      return { connected: true, tools };
    }

    case "mcpDisconnect": {
      const { serverId } = params as { serverId: string };
      if (!serverId) throw new Error("mcpDisconnect requires serverId");
      await mcpManager.disconnect(serverId);
      return { disconnected: true };
    }

    case "mcpDisconnectAll": {
      await mcpManager.disconnectAll();
      return { disconnected: true };
    }

    case "mcpListTools": {
      const { serverIds } = (params ?? {}) as { serverIds?: string[] };
      return mcpManager.listTools(serverIds);
    }

    case "mcpCallTool": {
      const { toolName, args } = params as { toolName: string; args: Record<string, unknown> };
      if (!toolName) throw new Error("mcpCallTool requires toolName");
      return await mcpManager.callTool(toolName, args ?? {});
    }

    case "mcpListConnected": {
      return mcpManager.getConnectedServerIds();
    }

    case "mcpListBuiltin": {
      return Object.entries(BUILTIN_MCP_SERVERS).map(([id, config]) => ({
        id,
        name: id,
        builtin: true,
        connected: mcpManager.isConnected(id),
      }));
    }

    default:
      throw new Error(`Unknown method: ${method}`);
  }
}

log(`Starting Agent Workbench sidecar v${VERSION}`);
emitEvent("sidecar:ready", { version: VERSION });
startRpcServer(handleRpc);
