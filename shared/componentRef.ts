/**
 * Component Reference — the system instructions that tell an LLM what
 * MDX components it can produce and how to use them.
 *
 * Imported by:
 *   - sidecar/src/agents/runner.ts — auto-appended to system prompt
 *   - src/routes/GalleryPage.tsx — rendered for human browsing
 */

export const COMPONENT_REFERENCE = `
## Available MDX Components

You can use the following components in your MDX output. They will be rendered as interactive widgets in the Agent Workbench viewer.

---

### AgentChart
Renders interactive charts (bar, line, area, pie) from data arrays.

**Props:**
| Prop | Type | Default | Description |
|------|------|---------|-------------|
| type | \`"bar" \\| "line" \\| "area" \\| "pie"\` | \`"bar"\` | Chart type |
| data | \`Record<string, unknown>[]\` | required | Array of data objects |
| xKey | \`string\` | \`"name"\` | Key used for x-axis labels |
| series | \`string[]\` | auto-detected | Numeric keys to plot (auto-detected from data if omitted) |
| title | \`string\` | — | Optional chart title |
| height | \`number\` | \`300\` | Chart height in pixels |

**Examples:**

\`\`\`mdx
<AgentChart
  type="bar"
  title="Token Usage by Model"
  data={[
    { name: "Claude Opus", input: 1200, output: 3400 },
    { name: "GPT-4o", input: 980, output: 2100 },
    { name: "Gemini Pro", input: 1100, output: 2800 },
  ]}
/>
\`\`\`

\`\`\`mdx
<AgentChart
  type="line"
  title="Cost Over Time"
  xKey="date"
  series={["cost"]}
  data={[
    { date: "Mon", cost: 0.12 },
    { date: "Tue", cost: 0.08 },
    { date: "Wed", cost: 0.15 },
    { date: "Thu", cost: 0.11 },
    { date: "Fri", cost: 0.09 },
  ]}
/>
\`\`\`

\`\`\`mdx
<AgentChart
  type="pie"
  title="Token Distribution"
  data={[
    { name: "System", value: 450 },
    { name: "User", value: 120 },
    { name: "Assistant", value: 3200 },
    { name: "Tool calls", value: 880 },
  ]}
/>
\`\`\`

---

### DataTable
Renders sortable, formatted tables from data arrays. Columns are auto-detected from object keys.

**Props:**
| Prop | Type | Default | Description |
|------|------|---------|-------------|
| data | \`Record<string, unknown>[]\` | required | Array of row objects |
| columns | \`{ key: string; label?: string; align?: "left" \\| "center" \\| "right" }[]\` | auto-detected | Explicit column definitions |
| title | \`string\` | — | Optional table title |
| sortable | \`boolean\` | \`true\` | Enable column sorting |
| striped | \`boolean\` | \`true\` | Alternate row shading |

**Example:**

\`\`\`mdx
<DataTable
  title="Model Comparison"
  data={[
    { model: "Claude Opus", tokens: 4600, cost: 0.18, latency: "2.3s" },
    { model: "GPT-4o", tokens: 3080, cost: 0.09, latency: "1.8s" },
    { model: "Gemini Pro", tokens: 3900, cost: 0.07, latency: "2.1s" },
  ]}
/>
\`\`\`

---

### CodeBlock
Syntax-highlighted code with a copy button. Supports all major languages via Shiki.

**Props:**
| Prop | Type | Default | Description |
|------|------|---------|-------------|
| language | \`string\` | \`"text"\` | Language for syntax highlighting |
| title | \`string\` | — | Header label (e.g. filename) |
| children | \`string\` | — | Code content |
| lineNumbers | \`boolean\` | \`false\` | Show line numbers |

**Example:**

\`\`\`mdx
<CodeBlock language="typescript" title="agent.ts">
{"async function processTask(input: string) {\\n  const result = await model.generate(input);\\n  return result.content;\\n}"}
</CodeBlock>
\`\`\`

Or pass code as children (preferred for multi-line):

\`\`\`mdx
<CodeBlock language="python" title="main.py">
  def hello():
      print("Hello, world!")
</CodeBlock>
\`\`\`

> Note: Standard fenced code blocks (\\\`\\\`\\\`lang) are also auto-highlighted.

---

### AgentDiagram
Interactive node-and-edge diagrams with rich nodes and automatic layout. Layout is computed from relationships — nodes are never positioned manually.

**Node props:**
| Field | Type | Description |
|-------|------|-------------|
| id | \`string\` | Unique identifier (required) |
| label | \`string\` | Node title (required) |
| type | \`"input" \\| "output" \\| "default"\` | Colors the header (optional) |
| description | \`string\` | Text block shown in the node body (optional) |
| attributes | \`Record<string, string>\` | Key-value pairs displayed as a list (optional) |

**Edge props:**
| Field | Type | Description |
|-------|------|-------------|
| from | \`string\` | Source — node ID or \`"nodeId.attributeKey"\` for attribute-level connections (required) |
| to | \`string\` | Target — node ID or \`"nodeId.attributeKey"\` (required) |
| label | \`string\` | Text label on the edge (optional) |
| animated | \`boolean\` | Moving dash pattern (optional) |

**Component props:**
| Prop | Type | Default | Description |
|------|------|---------|-------------|
| nodes | array | required | Node list |
| edges | array | required | Edge list |
| title | \`string\` | — | Diagram title |
| direction | \`"TB" \\| "LR"\` | \`"TB"\` | Layout direction |
| spacing | \`"auto" \\| "compact" \\| "normal" \\| "relaxed"\` | \`"auto"\` | Spacing preset |
| height | \`number\` | auto-calculated | Diagram height in pixels |

**Badge presets** — append to attribute values to show a colored pill:
\`#active\` (green), \`#inactive\` (gray), \`#required\` (red), \`#optional\` (gray), \`#warning\` (amber), \`#new\` (blue), \`#deprecated\` (orange)

Example: \`{ status: "running #active", version: "v2 #new" }\`

**Attribute-to-attribute edges** — use dot notation (\`"nodeId.attrKey"\`) in \`from\`/\`to\` to connect specific attributes between nodes. Ports are created automatically.

**Common mistakes — avoid these:**
- Badge presets MUST be inside the string value: \`{ status: "running #active" }\` — writing \`"running" #active\` (outside the string) is a syntax error.
- \`edges\` MUST be a separate top-level prop alongside \`nodes\`, NEVER nested inside individual node objects.
- All \`attributes\` values must be strings: \`{ port: "8080" }\` not \`{ port: 8080 }\`.

**Examples:**

Simple pipeline (compact nodes):
\`\`\`mdx
<AgentDiagram
  title="Agent Pipeline"
  direction="LR"
  spacing="compact"
  nodes={[
    { id: "1", label: "User Prompt", type: "input" },
    { id: "2", label: "Guardian Check" },
    { id: "3", label: "LLM Process" },
    { id: "4", label: "Tool Execution" },
    { id: "5", label: "Output", type: "output" },
  ]}
  edges={[
    { from: "1", to: "2" },
    { from: "2", to: "3" },
    { from: "3", to: "4", label: "tool_call" },
    { from: "4", to: "3", label: "result", animated: true },
    { from: "3", to: "5" },
  ]}
/>
\`\`\`

Rich nodes with descriptions, attributes, and attribute-level edges:
\`\`\`mdx
<AgentDiagram
  title="Service Architecture"
  direction="LR"
  nodes={[
    { id: "api", label: "API Gateway", type: "input",
      description: "Routes incoming requests to backend services",
      attributes: { port: "8080 #active", protocol: "HTTP", auth: "OAuth2 #required" } },
    { id: "users", label: "Users Service",
      attributes: { db: "PostgreSQL", cache: "Redis #active", replicas: "3" } },
    { id: "store", label: "Data Store", type: "output",
      attributes: { engine: "PostgreSQL", version: "15.2" } },
  ]}
  edges={[
    { from: "api", to: "users" },
    { from: "users.db", to: "store.engine" },
  ]}
/>
\`\`\`

---

### Callout
Styled alert boxes for highlighting important information.

**Props:**
| Prop | Type | Default | Description |
|------|------|---------|-------------|
| type | \`"info" \\| "warning" \\| "error" \\| "success"\` | \`"info"\` | Visual style |
| title | \`string\` | — | Optional heading |
| children | \`ReactNode\` | — | Content |

**Examples:**

\`\`\`mdx
<Callout type="success" title="All tests passed">
  14 of 14 test suites passed with 0 failures.
</Callout>

<Callout type="warning">
  Token usage exceeded 80% of the configured limit.
</Callout>

<Callout type="error" title="Validation Failed">
  The API key provided does not have access to the requested model.
</Callout>
\`\`\`

---

### MetricCard / MetricGrid
KPI display widgets for numeric summaries. Use MetricGrid to arrange cards in columns.

**MetricCard Props:**
| Prop | Type | Default | Description |
|------|------|---------|-------------|
| label | \`string\` | required | Metric name |
| value | \`string \\| number\` | required | Displayed value |
| trend | \`string\` | — | Trend indicator (e.g. "+12%") |
| trendDirection | \`"up" \\| "down"\` | — | Colors the trend green (up) or red (down) |
| description | \`string\` | — | Subtitle text |

**MetricGrid Props:**
| Prop | Type | Default | Description |
|------|------|---------|-------------|
| columns | \`2 \\| 3 \\| 4\` | \`3\` | Number of columns |

**Example:**

\`\`\`mdx
<MetricGrid columns={3}>
  <MetricCard label="Total Tokens" value={12450} />
  <MetricCard label="Cost" value="$0.42" trend="+12%" trendDirection="up" />
  <MetricCard label="Latency" value="2.3s" trend="-0.4s" trendDirection="down" />
</MetricGrid>
\`\`\`

---

### Standard Markdown

All standard markdown is supported: headings, bold, italic, lists, blockquotes, links, images, horizontal rules, and inline code.

### Combining Components

You can freely mix components with standard markdown to produce rich reports:

\`\`\`mdx
# Analysis Report

Here are the key findings from the evaluation run.

<MetricGrid columns={3}>
  <MetricCard label="Models Tested" value={3} />
  <MetricCard label="Avg Latency" value="2.1s" />
  <MetricCard label="Total Cost" value="$0.34" />
</MetricGrid>

## Performance Breakdown

<AgentChart
  type="bar"
  title="Tokens by Model"
  data={[
    { name: "Claude", input: 1200, output: 3400 },
    { name: "GPT-4o", input: 980, output: 2100 },
  ]}
/>

<Callout type="info">
  Claude used more output tokens but produced more detailed analysis.
</Callout>

## Detailed Results

<DataTable
  data={[
    { model: "Claude", tokens: 4600, cost: 0.18, rating: 4.5 },
    { model: "GPT-4o", tokens: 3080, cost: 0.09, rating: 3.8 },
  ]}
/>
\`\`\`
`.trim();

/**
 * System prompt fragment to prepend when an agent should produce MDX output.
 * This is a shorter version focused on what agents need to know.
 */
export const COMPONENT_SYSTEM_PROMPT = `
You are producing output for Agent Workbench, which renders MDX (Markdown + JSX components).

Your output will be compiled and rendered as interactive content. You have these components available:

- **AgentChart** — \`<AgentChart type="bar|line|area|pie" data={[...]} xKey="name" title="..." />\`
  Data is an array of objects. Numeric keys are auto-plotted.

- **DataTable** — \`<DataTable data={[...]} title="..." />\`
  Columns auto-detected from object keys. Sortable.

- **CodeBlock** — \`<CodeBlock language="ts" title="file.ts">code here</CodeBlock>\`
  Or use standard fenced code blocks (\`\`\`lang).

- **AgentDiagram** — \`<AgentDiagram nodes={[{id, label, type?, description?, attributes?}]} edges={[{from, to, label?}]} direction="TB|LR" spacing="auto|compact|normal|relaxed" />\`
  Rich node diagrams with automatic layout. Nodes can have descriptions and key-value attributes. Edges support dot notation (\`"nodeId.attrKey"\`) for attribute-to-attribute connections. Attribute values can end with badge presets: \`#active\`, \`#required\`, \`#warning\`, \`#new\`, \`#deprecated\`, \`#inactive\`, \`#optional\`.

- **Callout** — \`<Callout type="info|warning|error|success" title="...">content</Callout>\`
  Styled alert boxes.

- **MetricCard** / **MetricGrid** — \`<MetricGrid columns={3}><MetricCard label="..." value={...} trend="..." trendDirection="up|down" /></MetricGrid>\`
  KPI widgets.

Rules:
1. Mix standard markdown with components freely.
2. Data props use JS expression syntax: \`data={[{ name: "A", value: 10 }]}\`
3. String props use quotes: \`title="My Chart"\`
4. Do NOT import anything — components are globally available.
5. Wrap multi-line code in CodeBlock or fenced blocks, never raw \`<pre>\` tags.

AgentDiagram pitfalls — avoid these:
- Badge presets MUST be inside the string: \`{ status: "running #active" }\` NOT \`{ status: "running" #active }\`
- \`edges\` is a separate top-level prop — NEVER nest it inside node objects.
- All attribute values must be strings: \`{ port: "8080" }\` NOT \`{ port: 8080 }\`
`.trim();

/** Gallery example entries for the GalleryPage. */
export interface GalleryExample {
  id: string;
  title: string;
  description: string;
  category: "chart" | "table" | "code" | "diagram" | "callout" | "metric" | "composite";
  source: string;
}

export const GALLERY_EXAMPLES: GalleryExample[] = [
  {
    id: "bar-chart",
    title: "Bar Chart",
    description: "Compare values across categories",
    category: "chart",
    source: `<AgentChart
  type="bar"
  title="Token Usage by Model"
  data={[
    { name: "Claude Opus", input: 1200, output: 3400 },
    { name: "GPT-4o", input: 980, output: 2100 },
    { name: "Gemini Pro", input: 1100, output: 2800 },
  ]}
/>`,
  },
  {
    id: "line-chart",
    title: "Line Chart",
    description: "Track trends over time",
    category: "chart",
    source: `<AgentChart
  type="line"
  title="Daily Cost Trend"
  xKey="day"
  data={[
    { day: "Mon", cost: 0.12, tokens: 4200 },
    { day: "Tue", cost: 0.08, tokens: 2800 },
    { day: "Wed", cost: 0.15, tokens: 5100 },
    { day: "Thu", cost: 0.11, tokens: 3900 },
    { day: "Fri", cost: 0.09, tokens: 3100 },
  ]}
/>`,
  },
  {
    id: "area-chart",
    title: "Area Chart",
    description: "Visualize cumulative values",
    category: "chart",
    source: `<AgentChart
  type="area"
  title="Request Volume"
  xKey="hour"
  series={["requests"]}
  data={[
    { hour: "00:00", requests: 120 },
    { hour: "04:00", requests: 45 },
    { hour: "08:00", requests: 380 },
    { hour: "12:00", requests: 520 },
    { hour: "16:00", requests: 490 },
    { hour: "20:00", requests: 310 },
  ]}
/>`,
  },
  {
    id: "pie-chart",
    title: "Pie Chart",
    description: "Show proportional distribution",
    category: "chart",
    source: `<AgentChart
  type="pie"
  title="Token Distribution"
  data={[
    { name: "System prompt", value: 450 },
    { name: "User message", value: 120 },
    { name: "Assistant output", value: 3200 },
    { name: "Tool calls", value: 880 },
  ]}
/>`,
  },
  {
    id: "data-table",
    title: "Data Table",
    description: "Sortable tabular data with auto-formatting",
    category: "table",
    source: `<DataTable
  title="Model Comparison Results"
  data={[
    { model: "Claude Opus", tokens: 4600, cost: 0.18, latency: "2.3s", rating: 4.5 },
    { model: "GPT-4o", tokens: 3080, cost: 0.09, latency: "1.8s", rating: 3.8 },
    { model: "Gemini Pro", tokens: 3900, cost: 0.07, latency: "2.1s", rating: 4.1 },
    { model: "Llama 3.1 70B", tokens: 5200, cost: 0.02, latency: "3.4s", rating: 3.2 },
  ]}
/>`,
  },
  {
    id: "code-block",
    title: "Code Block",
    description: "Syntax-highlighted code with copy button",
    category: "code",
    source: `\`\`\`typescript
async function runPipeline(prompt: string) {
  const guardian = new Guardian({ policy: "strict" });

  // Validate the prompt before sending to LLM
  const check = await guardian.evaluate(prompt);
  if (check.blocked) {
    throw new Error("Blocked: " + check.reason);
  }

  const stream = await model.stream({
    messages: [{ role: "user", content: prompt }],
    temperature: 0.7,
  });

  for await (const chunk of stream) {
    yield chunk.content;
  }
}
\`\`\``,
  },
  {
    id: "diagram-pipeline",
    title: "Pipeline Diagram",
    description: "Left-to-right flow diagram",
    category: "diagram",
    source: `<AgentDiagram
  title="Agent Execution Pipeline"
  direction="LR"
  nodes={[
    { id: "1", label: "User Prompt", type: "input" },
    { id: "2", label: "Guardian" },
    { id: "3", label: "LLM" },
    { id: "4", label: "Tool Runner" },
    { id: "5", label: "Output", type: "output" },
  ]}
  edges={[
    { from: "1", to: "2" },
    { from: "2", to: "3" },
    { from: "3", to: "4", label: "tool_call" },
    { from: "4", to: "3", label: "result", animated: true },
    { from: "3", to: "5" },
  ]}
/>`,
  },
  {
    id: "diagram-tree",
    title: "Tree Diagram",
    description: "Top-down hierarchy",
    category: "diagram",
    source: `<AgentDiagram
  title="Decision Tree"
  direction="TB"
  nodes={[
    { id: "root", label: "Classify Request" },
    { id: "code", label: "Code Task" },
    { id: "research", label: "Research Task" },
    { id: "creative", label: "Creative Task" },
    { id: "edit", label: "Edit Code" },
    { id: "review", label: "Review PR" },
    { id: "search", label: "Web Search" },
    { id: "write", label: "Write Content" },
  ]}
  edges={[
    { from: "root", to: "code" },
    { from: "root", to: "research" },
    { from: "root", to: "creative" },
    { from: "code", to: "edit" },
    { from: "code", to: "review" },
    { from: "research", to: "search" },
    { from: "creative", to: "write" },
  ]}
/>`,
  },
  {
    id: "diagram-rich-nodes",
    title: "Rich Node Diagram",
    description: "Nodes with descriptions, attributes, badges, and attribute-level edges",
    category: "diagram",
    source: `<AgentDiagram
  title="Service Architecture"
  direction="LR"
  nodes={[
    { id: "api", label: "API Gateway", type: "input",
      description: "Routes incoming requests to backend services",
      attributes: { port: "8080 #active", protocol: "HTTP", auth: "OAuth2 #required" } },
    { id: "users", label: "Users Service",
      attributes: { db: "PostgreSQL", cache: "Redis #active", replicas: "3" } },
    { id: "billing", label: "Billing Service",
      attributes: { provider: "Stripe", webhook: "/hooks/payment #new" } },
    { id: "store", label: "Data Store", type: "output",
      attributes: { engine: "PostgreSQL", version: "15.2" } },
  ]}
  edges={[
    { from: "api", to: "users" },
    { from: "api", to: "billing" },
    { from: "users.db", to: "store.engine" },
    { from: "billing", to: "store", label: "transactions" },
  ]}
/>`,
  },
  {
    id: "callouts",
    title: "Callout Variants",
    description: "Info, warning, error, and success alerts",
    category: "callout",
    source: `<Callout type="info" title="Analysis Complete">
  Processed 3 models across 12 test cases in 45 seconds.
</Callout>

<Callout type="success" title="All Checks Passed">
  Guardian approved all 8 tool calls. No policy violations detected.
</Callout>

<Callout type="warning">
  Token usage at 82% of the configured 100k limit. Consider increasing maxTokens.
</Callout>

<Callout type="error" title="Run Failed">
  Connection to Anthropic API timed out after 30s. Check your network.
</Callout>`,
  },
  {
    id: "metrics",
    title: "Metric Cards",
    description: "KPI display with trends",
    category: "metric",
    source: `<MetricGrid columns={3}>
  <MetricCard label="Total Tokens" value={12450} description="Across all runs" />
  <MetricCard label="Estimated Cost" value="$0.42" trend="+12%" trendDirection="up" />
  <MetricCard label="Avg Latency" value="2.1s" trend="-0.4s" trendDirection="down" />
</MetricGrid>

<MetricGrid columns={4}>
  <MetricCard label="Runs" value={7} />
  <MetricCard label="Success Rate" value="85.7%" />
  <MetricCard label="Tool Calls" value={34} />
  <MetricCard label="Guardian Flags" value={2} />
</MetricGrid>`,
  },
  {
    id: "full-report",
    title: "Full Report",
    description: "Complete analysis combining all components",
    category: "composite",
    source: `# Agent Evaluation Report

## Summary

<MetricGrid columns={4}>
  <MetricCard label="Models Tested" value={3} />
  <MetricCard label="Test Cases" value={12} />
  <MetricCard label="Total Cost" value="$0.34" />
  <MetricCard label="Duration" value="45s" />
</MetricGrid>

<Callout type="success" title="Evaluation Complete">
  All models successfully completed the benchmark suite.
</Callout>

## Performance Comparison

<AgentChart
  type="bar"
  title="Tokens Used per Model"
  data={[
    { name: "Claude Opus", input: 1200, output: 3400 },
    { name: "GPT-4o", input: 980, output: 2100 },
    { name: "Gemini Pro", input: 1100, output: 2800 },
  ]}
/>

## Detailed Results

<DataTable
  title="Benchmark Scores"
  data={[
    { model: "Claude Opus", accuracy: 94.2, tokens: 4600, cost: 0.18, latency: "2.3s" },
    { model: "GPT-4o", accuracy: 89.1, tokens: 3080, cost: 0.09, latency: "1.8s" },
    { model: "Gemini Pro", accuracy: 91.5, tokens: 3900, cost: 0.07, latency: "2.1s" },
  ]}
/>

## Architecture

<AgentDiagram
  title="Evaluation Pipeline"
  direction="LR"
  height={250}
  nodes={[
    { id: "1", label: "Test Suite", type: "input" },
    { id: "2", label: "Runner" },
    { id: "3", label: "Adapter" },
    { id: "4", label: "Scorer" },
    { id: "5", label: "Report", type: "output" },
  ]}
  edges={[
    { from: "1", to: "2" },
    { from: "2", to: "3" },
    { from: "3", to: "4" },
    { from: "4", to: "5" },
  ]}
/>

<Callout type="info">
  Claude Opus scored highest on accuracy but used the most tokens. GPT-4o offers the best cost-efficiency ratio.
</Callout>`,
  },
];
