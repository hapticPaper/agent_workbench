/**
 * Built-in MCP tool servers implemented natively in the sidecar.
 * These require no external processes or packages.
 */

import { readFile, writeFile, mkdir, readdir, stat, rename, unlink } from "node:fs/promises";
import { existsSync } from "node:fs";
import type { McpToolResult } from "./client";

export interface BuiltinToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  handler(args: Record<string, unknown>): Promise<McpToolResult>;
}

// ── Fetch ─────────────────────────────────────────────────────────────

export const fetchBuiltins: BuiltinToolDef[] = [
  {
    name: "fetch",
    description: "Fetch a URL and return the response body as text.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "The URL to fetch" },
        method: { type: "string", description: "HTTP method", default: "GET" },
        headers: {
          type: "object",
          description: "HTTP headers",
          additionalProperties: { type: "string" },
        },
        body: { type: "string", description: "Request body for POST/PUT" },
      },
      required: ["url"],
    },
    async handler(args) {
      const url = args.url as string;
      const method = (args.method as string | undefined) ?? "GET";
      const headers = (args.headers as Record<string, string> | undefined) ?? {};
      const body = args.body as string | undefined;

      try {
        const response = await fetch(url, {
          method,
          headers,
          ...(body !== undefined ? { body } : {}),
        });
        const text = await response.text();
        return {
          content: response.ok
            ? text
            : `HTTP ${response.status} ${response.statusText}\n\n${text}`,
          isError: !response.ok,
        };
      } catch (err) {
        return {
          content: `Fetch error: ${err instanceof Error ? err.message : String(err)}`,
          isError: true,
        };
      }
    },
  },
];

// ── Filesystem ────────────────────────────────────────────────────────

export const filesystemBuiltins: BuiltinToolDef[] = [
  {
    name: "read_file",
    description: "Read the full contents of a file as text.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute or relative path to the file" },
      },
      required: ["path"],
    },
    async handler(args) {
      try {
        const content = await readFile(args.path as string, "utf-8");
        return { content, isError: false };
      } catch (err) {
        return { content: String(err), isError: true };
      }
    },
  },

  {
    name: "write_file",
    description: "Write text content to a file, creating it if it doesn't exist.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path to write to" },
        content: { type: "string", description: "Content to write" },
      },
      required: ["path", "content"],
    },
    async handler(args) {
      try {
        await writeFile(args.path as string, args.content as string, "utf-8");
        return { content: `Wrote ${(args.content as string).length} bytes to ${args.path}`, isError: false };
      } catch (err) {
        return { content: String(err), isError: true };
      }
    },
  },

  {
    name: "list_directory",
    description: "List the contents of a directory.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Directory path to list" },
      },
      required: ["path"],
    },
    async handler(args) {
      try {
        const entries = await readdir(args.path as string, { withFileTypes: true });
        const lines = entries.map((e) => `${e.isDirectory() ? "[dir]  " : "[file] "}${e.name}`);
        return { content: lines.join("\n") || "(empty)", isError: false };
      } catch (err) {
        return { content: String(err), isError: true };
      }
    },
  },

  {
    name: "create_directory",
    description: "Create a directory (and any missing parents).",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Directory path to create" },
      },
      required: ["path"],
    },
    async handler(args) {
      try {
        await mkdir(args.path as string, { recursive: true });
        return { content: `Created ${args.path}`, isError: false };
      } catch (err) {
        return { content: String(err), isError: true };
      }
    },
  },

  {
    name: "move_file",
    description: "Move or rename a file or directory.",
    inputSchema: {
      type: "object",
      properties: {
        source: { type: "string", description: "Current path" },
        destination: { type: "string", description: "New path" },
      },
      required: ["source", "destination"],
    },
    async handler(args) {
      try {
        await rename(args.source as string, args.destination as string);
        return { content: `Moved ${args.source} → ${args.destination}`, isError: false };
      } catch (err) {
        return { content: String(err), isError: true };
      }
    },
  },

  {
    name: "delete_file",
    description: "Delete a file.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path of the file to delete" },
      },
      required: ["path"],
    },
    async handler(args) {
      try {
        await unlink(args.path as string);
        return { content: `Deleted ${args.path}`, isError: false };
      } catch (err) {
        return { content: String(err), isError: true };
      }
    },
  },

  {
    name: "file_exists",
    description: "Check whether a file or directory exists.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path to check" },
      },
      required: ["path"],
    },
    async handler(args) {
      const exists = existsSync(args.path as string);
      return { content: exists ? "exists" : "not found", isError: false };
    },
  },

  {
    name: "get_file_info",
    description: "Get metadata (size, modification time, type) for a file or directory.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path to inspect" },
      },
      required: ["path"],
    },
    async handler(args) {
      try {
        const s = await stat(args.path as string);
        const info = {
          type: s.isDirectory() ? "directory" : s.isFile() ? "file" : "other",
          size: s.size,
          modified: s.mtime.toISOString(),
          created: s.birthtime.toISOString(),
        };
        return { content: JSON.stringify(info, null, 2), isError: false };
      } catch (err) {
        return { content: String(err), isError: true };
      }
    },
  },
];
