/**
 * Agent Workbench Sidecar — entry point.
 * Communicates with the Tauri frontend via JSON-RPC over stdin/stdout.
 */

import { startRpcServer, emitEvent } from "./src/rpc";
import { registerBuiltinAdapters, listAdapters, getAdapter } from "./src/agents/registry";
import { startRun, abortRun, isRunActive } from "./src/agents/runner";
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
} from "./src/storage/workspaces";
import type { AgentRun, Workspace, WorkspaceSettings } from "../shared/types/models";

const VERSION = "0.1.0";

// Log to stderr so it doesn't interfere with the JSON-RPC protocol on stdout
function log(...args: unknown[]): void {
  console.error("[sidecar]", ...args);
}

// Register all built-in adapters
registerBuiltinAdapters();
log("Registered adapters:", listAdapters().map((a) => a.id).join(", "));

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
      return { runId: run.id };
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
        tags?: string[];
        qualityRating?: number | null;
      };
      if (!runId) throw new Error("updateRunMeta requires runId");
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
      const { rootPath } = params as { rootPath: string };
      if (!rootPath) throw new Error("listSkills requires rootPath");
      const skillsDir = (await import("node:path")).join(rootPath, "skills");
      if (!(await pathExists(skillsDir))) {
        // Auto-seed starter skill on first access
        await seedStarterSkills(rootPath);
        if (!(await pathExists(skillsDir))) return [];
      }
      const tree = await buildFileTree(skillsDir);
      const skills: { id: string; name: string; path: string; content: string }[] = [];
      for (const node of tree) {
        if (node.type === "file" && (node.name.endsWith(".md") || node.name.endsWith(".mdx"))) {
          const fullPath = (await import("node:path")).join(skillsDir, node.name);
          const content = await readFileContent(fullPath);
          const parsed = parseSkill(node.name.replace(/\.(md|mdx)$/, ""), content, node.name);
          skills.push({
            id: parsed.id,
            name: parsed.name || node.name,
            path: fullPath,
            content,
          });
        }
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

    default:
      throw new Error(`Unknown method: ${method}`);
  }
}

log(`Starting Agent Workbench sidecar v${VERSION}`);
emitEvent("sidecar:ready", { version: VERSION });
startRpcServer(handleRpc);
