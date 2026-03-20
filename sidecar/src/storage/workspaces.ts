/**
 * Workspace management — stores workspace configurations on disk.
 */

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { existsSync } from "node:fs";
import type { Workspace, WorkspaceSettings } from "../../../shared/types/models";

const WORKSPACES_DIR = join(
  process.env.HOME ?? "/tmp",
  ".agent-workbench",
  "workspaces",
);

/**
 * Starter skills embedded directly so they're available on any machine
 * regardless of how the app is installed — no filesystem dependency on the
 * source tree.
 *
 * Source of truth: keep these in sync with shared/skills/*.md
 */
export const EMBEDDED_SKILLS: Record<string, string> = {
  "components.md": `---
name: components
description: Reference for available MDX widgets in Agent Workbench output
tags: [system, mdx, components]
---

# Agent Workbench — Component Reference

Your output is MDX (Markdown + JSX components). The app compiles and renders it directly. Standard markdown works normally. The following components are globally available — do not import anything.

---

## AgentChart

Interactive charts from data arrays. Supports bar, line, area, and pie types.

Props:
- type: "bar" | "line" | "area" | "pie" (default: "bar")
- data: array of objects (required) — each object is one data point
- xKey: string (default: "name") — key for x-axis labels
- series: string[] (optional) — numeric keys to plot; auto-detected if omitted
- title: string (optional)
- height: number (default: 300)

Bar/line/area: objects need one string key (category) and numeric keys (values).
Pie: objects need "name" and "value" keys.

\`\`\`
<AgentChart
  type="bar"
  title="Token Usage"
  data={[
    { name: "Claude", input: 1200, output: 3400 },
    { name: "GPT-4o", input: 980, output: 2100 },
  ]}
/>
\`\`\`

\`\`\`
<AgentChart
  type="pie"
  title="Distribution"
  data={[
    { name: "System", value: 450 },
    { name: "User", value: 120 },
    { name: "Assistant", value: 3200 },
  ]}
/>
\`\`\`

---

## DataTable

Sortable table. Columns auto-detected from object keys.

Props:
- data: array of objects (required) — each object is one row
- columns: array of { key, label?, align? } (optional) — explicit column definitions
- title: string (optional)
- sortable: boolean (default: true)
- striped: boolean (default: true)

\`\`\`
<DataTable
  title="Model Comparison"
  data={[
    { model: "Claude", tokens: 4600, cost: 0.18, latency: "2.3s" },
    { model: "GPT-4o", tokens: 3080, cost: 0.09, latency: "1.8s" },
  ]}
/>
\`\`\`

---

## AgentDiagram

Interactive node-and-edge diagrams with rich nodes and automatic layout. Layout is computed from relationships — you never position nodes manually.

Node props: { id, label, type?, description?, attributes? }
- id and label required, everything else optional
- description: text block shown in node body
- attributes: plain key-value object, e.g. { port: "8080", status: "active #active" }
- Badge presets: append #active, #inactive, #required, #optional, #warning, #new, or #deprecated INSIDE the string value (e.g. "8080 #active" not "8080" #active)
- All attribute values must be strings (not booleans or numbers)

Edge props: { from, to, label?, animated? }
- edges is a SEPARATE top-level prop — never nest it inside node objects
- Use dot notation for attribute-level connections: "nodeId.attrKey"

Component props:
- title, direction ("TB" | "LR"), spacing ("auto" | "compact" | "normal" | "relaxed"), height

Simple pipeline:
\`\`\`
<AgentDiagram
  title="Pipeline"
  direction="LR"
  spacing="compact"
  nodes={[
    { id: "1", label: "Input", type: "input" },
    { id: "2", label: "Process" },
    { id: "3", label: "Output", type: "output" },
  ]}
  edges={[
    { from: "1", to: "2" },
    { from: "2", to: "3", label: "result", animated: true },
  ]}
/>
\`\`\`

Rich nodes with attributes and attribute-level edges:
\`\`\`
<AgentDiagram
  title="Service Architecture"
  direction="LR"
  nodes={[
    { id: "api", label: "API Gateway", type: "input",
      description: "Routes requests to backend services",
      attributes: { port: "8080 #active", auth: "OAuth2 #required" } },
    { id: "db", label: "Database", type: "output",
      attributes: { engine: "PostgreSQL", version: "15.2" } },
  ]}
  edges={[
    { from: "api", to: "db" },
    { from: "api.port", to: "db.engine" },
  ]}
/>
\`\`\`

---

## Callout

Styled alert/info boxes with four types.

Props:
- type: "info" | "warning" | "error" | "success" (default: "info")
- title: string (optional)
- children: content inside the tags

\`\`\`
<Callout type="success" title="All Passed">
  14 of 14 test cases passed.
</Callout>

<Callout type="warning">
  Token usage approaching limit.
</Callout>
\`\`\`

---

## MetricCard and MetricGrid

KPI widgets. MetricGrid arranges cards in columns.

MetricCard props:
- label: string (required)
- value: string | number (required)
- trend: string (optional) — e.g. "+12%"
- trendDirection: "up" | "down" (optional) — colors trend green/red
- description: string (optional)

MetricGrid props:
- columns: 2 | 3 | 4 (default: 3)

\`\`\`
<MetricGrid columns={3}>
  <MetricCard label="Total Tokens" value={12450} />
  <MetricCard label="Cost" value="$0.42" trend="+12%" trendDirection="up" />
  <MetricCard label="Latency" value="2.1s" trend="-0.4s" trendDirection="down" />
</MetricGrid>
\`\`\`

---

## Code Blocks

Use standard fenced code blocks — all major languages are highlighted via Shiki with a copy button.

\`\`\`\`
\`\`\`typescript
function hello() {
  console.log("Hello");
}
\`\`\`
\`\`\`\`

---

## Rules

1. Output valid MDX directly — no preamble, no wrapping.
2. Do not import anything. All components above are globally available.
3. Data props use JS expression syntax: \`data={[{ name: "A", value: 10 }]}\`
4. String props use quotes: \`title="My Chart"\`
5. Mix standard markdown freely with components.
6. For code, use fenced code blocks — not raw \`<pre>\` tags.
`,

  "workbench-validation.md": `---
name: workbench-validation
description: Test skill — produces an MDX document using all available components
tags: [starter, validation, mdx]
---

# Workbench Validation Task

Produce an MDX document that uses every available component at least once (AgentChart, DataTable, AgentDiagram, Callout, MetricCard/MetricGrid, and code blocks). Use realistic, coherent data — for example, an analysis report, a benchmark comparison, or a system health dashboard.

Your output is the raw MDX text; Agent Workbench will compile and render it.
`,
};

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
 * Writes from embedded content. Skips files that already exist.
 */
export async function seedStarterSkills(rootPath: string): Promise<boolean> {
  if (!rootPath) return false;

  const skillsDir = join(rootPath, "skills");
  await mkdir(skillsDir, { recursive: true });

  let seeded = false;
  for (const [filename, content] of Object.entries(EMBEDDED_SKILLS)) {
    const dest = join(skillsDir, filename);
    if (existsSync(dest)) continue;

    await writeFile(dest, content, "utf-8");
    seeded = true;
  }
  return seeded;
}
