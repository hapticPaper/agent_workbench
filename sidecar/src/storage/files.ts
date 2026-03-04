/**
 * Filesystem operations for the sidecar — reading/writing skill and
 * playbook files within a workspace directory.
 */

import { readdir, readFile, writeFile, mkdir, stat } from "node:fs/promises";
import { join, extname, basename, relative } from "node:path";

export interface FileTreeNode {
  name: string;
  path: string;
  type: "file" | "directory";
  children?: FileTreeNode[];
}

/** Recursively build a file tree from a directory. */
export async function buildFileTree(
  dirPath: string,
  basePath?: string,
): Promise<FileTreeNode[]> {
  const base = basePath ?? dirPath;
  const entries = await readdir(dirPath, { withFileTypes: true });
  const nodes: FileTreeNode[] = [];

  for (const entry of entries) {
    // Skip hidden files and node_modules
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;

    const fullPath = join(dirPath, entry.name);
    const relPath = relative(base, fullPath);

    if (entry.isDirectory()) {
      const children = await buildFileTree(fullPath, base);
      nodes.push({
        name: entry.name,
        path: relPath,
        type: "directory",
        children,
      });
    } else {
      nodes.push({
        name: entry.name,
        path: relPath,
        type: "file",
      });
    }
  }

  // Sort: directories first, then alphabetical
  nodes.sort((a, b) => {
    if (a.type !== b.type) return a.type === "directory" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return nodes;
}

/** Read a file's content as UTF-8 string. */
export async function readFileContent(filePath: string): Promise<string> {
  return readFile(filePath, "utf-8");
}

/** Write content to a file, creating parent directories as needed. */
export async function writeFileContent(
  filePath: string,
  content: string,
): Promise<void> {
  const dir = join(filePath, "..");
  await mkdir(dir, { recursive: true });
  await writeFile(filePath, content, "utf-8");
}

/** Create an empty file at the given path, creating parent dirs as needed. */
export async function createFile(filePath: string): Promise<void> {
  const dir = join(filePath, "..");
  await mkdir(dir, { recursive: true });
  await writeFile(filePath, "", "utf-8");
}

/** Create a directory at the given path, creating parent dirs as needed. */
export async function createDirectory(dirPath: string): Promise<void> {
  await mkdir(dirPath, { recursive: true });
}

/** Check if a path exists and is a directory. */
export async function isDirectory(path: string): Promise<boolean> {
  try {
    const s = await stat(path);
    return s.isDirectory();
  } catch {
    return false;
  }
}

/** Check if a file or directory exists. */
export async function pathExists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}
