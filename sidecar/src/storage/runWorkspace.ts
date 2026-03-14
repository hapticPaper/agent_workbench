/**
 * Run workspace — manages the temporary directory where input files are staged
 * for a run. For in-place mode, originals are snapshotted so changes can be
 * diffed and selectively merged back after the run.
 */

import {
  readFile,
  writeFile,
  mkdir,
  cp,
  readdir,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, basename } from "node:path";
import type { RunInputFile } from "../../../shared/types/models";

const RUNS_DIR = join(process.env.HOME ?? "/tmp", ".agent-workbench", "runs");

export interface RunWorkspaceManifest {
  inputs: Array<{
    originalPath: string;
    workspaceName: string;
    isDirectory: boolean;
  }>;
}

export interface FileChange {
  /** Relative path inside workspace (e.g. "data.csv" or "src/index.ts") */
  relativePath: string;
  /** Original absolute path on disk */
  originalPath: string;
  type: "modified" | "added" | "deleted";
  originalContent: string | null;
  newContent: string | null;
}

function workspaceDir(runId: string): string {
  return join(RUNS_DIR, runId, "workspace");
}

function originalDir(runId: string): string {
  return join(RUNS_DIR, runId, "original");
}

function manifestPath(runId: string): string {
  return join(RUNS_DIR, runId, "manifest.json");
}

/**
 * Copy a file or directory tree into destDir using the entry's basename as the
 * top-level name. Returns the name used.
 */
async function copyEntry(
  src: string,
  destDir: string,
  isDirectory: boolean,
): Promise<string> {
  const name = basename(src);
  const dest = join(destDir, name);
  if (isDirectory) {
    await cp(src, dest, { recursive: true });
  } else {
    await cp(src, dest);
  }
  return name;
}

/**
 * Set up the run workspace: copy input files into a temp directory so the
 * agent works on copies. For in-place mode, also snapshot originals.
 * Returns the workspace path.
 */
export async function setupRunWorkspace(
  runId: string,
  inputFiles: RunInputFile[],
  inplace: boolean,
): Promise<string> {
  const ws = workspaceDir(runId);
  const orig = originalDir(runId);

  await mkdir(ws, { recursive: true });
  if (inplace) await mkdir(orig, { recursive: true });

  const manifest: RunWorkspaceManifest = { inputs: [] };

  for (const file of inputFiles) {
    if (!existsSync(file.path)) continue;

    const name = await copyEntry(file.path, ws, file.isDirectory);
    if (inplace) await copyEntry(file.path, orig, file.isDirectory);

    manifest.inputs.push({
      originalPath: file.path,
      workspaceName: name,
      isDirectory: file.isDirectory,
    });
  }

  await writeFile(manifestPath(runId), JSON.stringify(manifest, null, 2), "utf-8");
  return ws;
}

/**
 * Read the manifest for an existing run workspace.
 */
async function readManifest(runId: string): Promise<RunWorkspaceManifest | null> {
  const mp = manifestPath(runId);
  if (!existsSync(mp)) return null;
  return JSON.parse(await readFile(mp, "utf-8")) as RunWorkspaceManifest;
}

/**
 * Recursively collect all relative file paths under a directory.
 */
async function collectFiles(
  dir: string,
  prefix = "",
): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const paths: string[] = [];
  for (const e of entries) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) {
      paths.push(...(await collectFiles(join(dir, e.name), rel)));
    } else {
      paths.push(rel);
    }
  }
  return paths;
}

/**
 * Compute changes between the run workspace and the original snapshot.
 * Only valid for in-place runs.
 */
export async function getRunChanges(runId: string): Promise<FileChange[]> {
  const manifest = await readManifest(runId);
  if (!manifest) return [];

  const ws = workspaceDir(runId);
  const orig = originalDir(runId);
  const changes: FileChange[] = [];

  for (const entry of manifest.inputs) {
    const wsEntry = join(ws, entry.workspaceName);
    const origEntry = join(orig, entry.workspaceName);

    if (entry.isDirectory) {
      // Collect all files in the workspace subtree
      const wsFiles = existsSync(wsEntry)
        ? await collectFiles(wsEntry, entry.workspaceName)
        : [];
      const origFiles = existsSync(origEntry)
        ? await collectFiles(origEntry, entry.workspaceName)
        : [];

      const wsSet = new Set(wsFiles);
      const origSet = new Set(origFiles);

      // Modified or added
      for (const rel of wsFiles) {
        const wsPath = join(ws, rel);
        const origPath = join(orig, rel);
        const originalAbsPath = join(entry.originalPath, rel.slice(entry.workspaceName.length + 1));

        if (!origSet.has(rel)) {
          const newContent = await readFile(wsPath, "utf-8").catch(() => null);
          changes.push({
            relativePath: rel,
            originalPath: originalAbsPath,
            type: "added",
            originalContent: null,
            newContent,
          });
        } else {
          const [newContent, originalContent] = await Promise.all([
            readFile(wsPath, "utf-8").catch(() => null),
            readFile(origPath, "utf-8").catch(() => null),
          ]);
          if (newContent !== originalContent) {
            changes.push({
              relativePath: rel,
              originalPath: originalAbsPath,
              type: "modified",
              originalContent,
              newContent,
            });
          }
        }
      }

      // Deleted
      for (const rel of origFiles) {
        if (!wsSet.has(rel)) {
          const origPath = join(orig, rel);
          const originalAbsPath = join(entry.originalPath, rel.slice(entry.workspaceName.length + 1));
          changes.push({
            relativePath: rel,
            originalPath: originalAbsPath,
            type: "deleted",
            originalContent: await readFile(origPath, "utf-8").catch(() => null),
            newContent: null,
          });
        }
      }
    } else {
      const wsPath = join(ws, entry.workspaceName);
      const origPath = join(orig, entry.workspaceName);
      const [newContent, originalContent] = await Promise.all([
        readFile(wsPath, "utf-8").catch(() => null),
        readFile(origPath, "utf-8").catch(() => null),
      ]);

      if (newContent === null && originalContent !== null) {
        changes.push({ relativePath: entry.workspaceName, originalPath: entry.originalPath, type: "deleted", originalContent, newContent: null });
      } else if (newContent !== null && originalContent === null) {
        changes.push({ relativePath: entry.workspaceName, originalPath: entry.originalPath, type: "added", originalContent: null, newContent });
      } else if (newContent !== originalContent) {
        changes.push({ relativePath: entry.workspaceName, originalPath: entry.originalPath, type: "modified", originalContent, newContent });
      }
    }
  }

  return changes;
}

/**
 * Apply selected changes back to their original paths.
 * For "deleted" type, the original file is removed.
 * For "modified" / "added", the workspace version overwrites the original.
 */
export async function applyRunChanges(
  runId: string,
  relativePaths: string[],
): Promise<void> {
  const manifest = await readManifest(runId);
  if (!manifest) return;

  const ws = workspaceDir(runId);
  const changes = await getRunChanges(runId);
  const selected = new Set(relativePaths);

  for (const change of changes) {
    if (!selected.has(change.relativePath)) continue;

    if (change.type === "deleted") {
      const { unlink } = await import("node:fs/promises");
      await unlink(change.originalPath).catch(() => {});
    } else if (change.newContent !== null) {
      // Ensure parent dir exists
      const { mkdir: mkdirFn } = await import("node:fs/promises");
      const { dirname } = await import("node:path");
      await mkdirFn(dirname(change.originalPath), { recursive: true });
      await writeFile(change.originalPath, change.newContent, "utf-8");
    }
  }
}
