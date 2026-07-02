/**
 * Stage the playwright MCP packages for Tauri bundling.
 *
 * The packaged app's sidecar spawns @playwright/mcp/cli.js with node, but a
 * release bundle has no node_modules — this copies the three packages
 * (dereferencing bun's store symlinks) into sidecar/dist/bundle/node_modules,
 * which the bundle config maps to Resources/node_modules. At runtime the
 * sidecar's cwd is the resource dir, so its cwd-relative candidate
 * `node_modules/@playwright/mcp/cli.js` resolves.
 *
 * Run automatically by `bun run tauri:build:mac`.
 */
import { cpSync, rmSync, mkdirSync, realpathSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";

const REPO = join(import.meta.dir, "..");
const OUT = join(REPO, "sidecar", "dist", "bundle", "node_modules");

rmSync(OUT, { recursive: true, force: true });

// Resolve from the sidecar package so we stage exactly what dev runs.
const mcpEntry = Bun.resolveSync("@playwright/mcp", join(REPO, "sidecar"));
const mcpRoot = realpathSync(dirname(mcpEntry));

const packages: Array<[name: string, root: string]> = [["@playwright/mcp", mcpRoot]];
for (const dep of ["playwright", "playwright-core"]) {
  const entry = Bun.resolveSync(dep, mcpRoot);
  // entry is <pkg>/index.js (or similar top-level file); its dir is the root.
  packages.push([dep, realpathSync(dirname(entry))]);
}

for (const [name, root] of packages) {
  if (!existsSync(join(root, "package.json"))) {
    throw new Error(`Resolved ${name} to ${root}, but there's no package.json there`);
  }
  const dest = join(OUT, name);
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(root, dest, { recursive: true, dereference: true });
  console.log(`bundled ${name} <- ${root}`);
}
console.log(`staged MCP bundle at ${OUT}`);
