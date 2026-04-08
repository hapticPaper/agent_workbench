/**
 * Run persistence — stores and retrieves completed agent runs.
 * Uses JSON files on disk for simplicity.
 */

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { existsSync } from "node:fs";
import type { AgentRun } from "../../../shared/types/models";

// ── Storage path ─────────────────────────────────────────────────────

const RUNS_DIR = join(
  process.env.HOME ?? "/tmp",
  ".agent-workbench",
  "runs",
);

async function ensureDir(): Promise<void> {
  if (!existsSync(RUNS_DIR)) {
    await mkdir(RUNS_DIR, { recursive: true });
  }
}

function runPath(runId: string): string {
  return join(RUNS_DIR, `${runId}.json`);
}

// ── Public API ───────────────────────────────────────────────────────

/**
 * Save a completed run to disk.
 */
export async function saveRun(run: AgentRun): Promise<void> {
  await ensureDir();
  await writeFile(runPath(run.id), JSON.stringify(run, null, 2), "utf-8");
}

/** Apply defaults to RunConfig fields that may be missing in older persisted runs. */
function normalizeConfig(config: AgentRun["config"]): AgentRun["config"] {
  return {
    ...config,
    baseUrl: config.baseUrl ?? "",
    systemPrompt: config.systemPrompt ?? "",
    temperature: config.temperature ?? 1.0,
    maxTokens: config.maxTokens ?? 4096,
    maxToolTurns: config.maxToolTurns ?? 25,
    enabledServers: config.enabledServers ?? [],
    inputFiles: config.inputFiles ?? [],
    inplace: config.inplace ?? false,
  };
}

/**
 * Load a run by ID.
 */
export async function loadRun(runId: string): Promise<AgentRun | null> {
  const path = runPath(runId);
  if (!existsSync(path)) return null;

  const content = await readFile(path, "utf-8");
  const run = JSON.parse(content) as AgentRun;
  run.config = normalizeConfig(run.config);
  run.label = run.label ?? "";
  return run;
}

/**
 * List all saved runs, sorted by start time (newest first).
 * If workspaceId is provided, only returns runs for that workspace.
 */
export async function listRuns(workspaceId?: string): Promise<AgentRun[]> {
  await ensureDir();

  const { readdir } = await import("node:fs/promises");
  const files = await readdir(RUNS_DIR);

  const runs: AgentRun[] = [];
  for (const file of files) {
    if (!file.endsWith(".json")) continue;
    try {
      const content = await readFile(join(RUNS_DIR, file), "utf-8");
      const run = JSON.parse(content) as AgentRun;
      run.config = normalizeConfig(run.config);
      run.label = run.label ?? "";
      if (workspaceId && run.workspaceId !== workspaceId) continue;
      runs.push(run);
    } catch {
      // Skip corrupt files
    }
  }

  // Sort newest first
  runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return runs;
}

/**
 * Delete a saved run.
 */
export async function deleteRun(runId: string): Promise<boolean> {
  const path = runPath(runId);
  if (!existsSync(path)) return false;

  const { unlink } = await import("node:fs/promises");
  await unlink(path);
  return true;
}

/**
 * Update a run's metadata (tags, annotations, quality rating).
 */
export async function updateRunMeta(
  runId: string,
  updates: {
    label?: string;
    tags?: string[];
    qualityRating?: number | null;
    annotations?: AgentRun["annotations"];
  },
): Promise<AgentRun | null> {
  const run = await loadRun(runId);
  if (!run) return null;

  if (updates.label !== undefined) run.label = updates.label;
  if (updates.tags !== undefined) run.tags = updates.tags;
  if (updates.qualityRating !== undefined) run.qualityRating = updates.qualityRating;
  if (updates.annotations !== undefined) run.annotations = updates.annotations;

  await saveRun(run);
  return run;
}
