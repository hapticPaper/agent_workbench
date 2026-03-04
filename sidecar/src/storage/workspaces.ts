/**
 * Workspace management — stores workspace configurations on disk.
 */

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import type { Workspace, WorkspaceSettings } from "../../../shared/types/models";

const WORKSPACES_DIR = join(
  process.env.HOME ?? "/tmp",
  ".agent-workbench",
  "workspaces",
);

const INDEX_FILE = join(WORKSPACES_DIR, "index.json");

/** Starter skill files seeded into new workspaces. */
const SKILLS_SOURCE_DIR = join(
  dirname(new URL(import.meta.url).pathname),
  "..", "..", "..", "shared", "skills",
);
const STARTER_SKILLS = ["components.md", "workbench-validation.md"];

async function ensureDir(): Promise<void> {
  if (!existsSync(WORKSPACES_DIR)) {
    await mkdir(WORKSPACES_DIR, { recursive: true });
  }
}

function workspacePath(id: string): string {
  return join(WORKSPACES_DIR, `${id}.json`);
}

const defaultSettings: WorkspaceSettings = {
  rootPath: "",
  defaultProviderId: null,
  defaultModelId: null,
  defaultIsolationLevel: "process",
  guardianEnabled: true,
};

export async function createWorkspace(
  name: string,
  description: string = "",
  rootPath: string = "",
): Promise<Workspace> {
  await ensureDir();

  const workspace: Workspace = {
    id: crypto.randomUUID(),
    name,
    description,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    settings: { ...defaultSettings, rootPath },
  };

  await writeFile(workspacePath(workspace.id), JSON.stringify(workspace, null, 2), "utf-8");
  return workspace;
}

export async function loadWorkspace(id: string): Promise<Workspace | null> {
  const path = workspacePath(id);
  if (!existsSync(path)) return null;

  const content = await readFile(path, "utf-8");
  return JSON.parse(content) as Workspace;
}

export async function listWorkspaces(): Promise<Workspace[]> {
  await ensureDir();

  const { readdir } = await import("node:fs/promises");
  const files = await readdir(WORKSPACES_DIR);

  const workspaces: Workspace[] = [];
  for (const file of files) {
    if (!file.endsWith(".json") || file === "index.json") continue;
    try {
      const content = await readFile(join(WORKSPACES_DIR, file), "utf-8");
      workspaces.push(JSON.parse(content) as Workspace);
    } catch {
      // Skip corrupt files
    }
  }

  workspaces.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return workspaces;
}

export async function updateWorkspace(
  id: string,
  updates: Partial<Pick<Workspace, "name" | "description" | "settings">>,
): Promise<Workspace | null> {
  const workspace = await loadWorkspace(id);
  if (!workspace) return null;

  if (updates.name !== undefined) workspace.name = updates.name;
  if (updates.description !== undefined) workspace.description = updates.description;
  if (updates.settings !== undefined) workspace.settings = updates.settings;
  workspace.updatedAt = new Date().toISOString();

  await writeFile(workspacePath(id), JSON.stringify(workspace, null, 2), "utf-8");
  return workspace;
}

export async function deleteWorkspace(id: string): Promise<boolean> {
  const path = workspacePath(id);
  if (!existsSync(path)) return false;

  const { unlink } = await import("node:fs/promises");
  await unlink(path);
  return true;
}

/**
 * Seed starter skills into a workspace's root path.
 * Copies from shared/skills/. Skips files that already exist.
 */
export async function seedStarterSkills(rootPath: string): Promise<boolean> {
  if (!rootPath) return false;

  const skillsDir = join(rootPath, "skills");
  await mkdir(skillsDir, { recursive: true });

  let seeded = false;
  for (const file of STARTER_SKILLS) {
    const dest = join(skillsDir, file);
    if (existsSync(dest)) continue;

    const src = join(SKILLS_SOURCE_DIR, file);
    if (!existsSync(src)) continue;

    const content = readFileSync(src, "utf-8");
    await writeFile(dest, content, "utf-8");
    seeded = true;
  }
  return seeded;
}
