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

### Image
Display an image. Source can be a base64 data URI, an external URL, or a local filesystem path — the component auto-detects which.

**Props:**
| Prop | Type | Default | Description |
|------|------|---------|-------------|
| src | \`string\` | required | \`data:...\` (base64), \`http(s)://...\` (URL), or absolute filesystem path (local file) |
| alt | \`string\` | \`""\` | Accessible description |
| caption | \`string\` | — | Optional caption rendered below the image |
| width | \`number \\| string\` | \`540\` | CSS width (e.g. \`400\` or \`"50%"\`). Defaults to 540 px so images don't render full-size — pass an explicit value to override. If only \`height\` is set, width is left unconstrained so aspect ratio is preserved. |
| height | \`number \\| string\` | — | CSS height |
| fit | \`"cover" \\| "contain" \\| "fill" \\| "none" \\| "scale-down"\` | \`"contain"\` | How the image fills its box (object-fit) |
| align | \`"left" \\| "center" \\| "right"\` | \`"center"\` | Horizontal alignment within the prose |
| rounded | \`boolean\` | \`true\` | Rounded corners |

**Examples:**

Default size — omit \`width\` and the image renders at 540 px:
\`\`\`mdx
<Image
  src="/haptic-loading-sm.png"
  alt="Haptic loading splash"
  caption="Bundled asset from public/"
/>
\`\`\`

Override the size when needed (smaller, larger, or percentage):
\`\`\`mdx
<Image
  src="/haptic-loading-sm.png"
  alt="Haptic loading splash"
  width={300}
/>
\`\`\`

Local filesystem path (Tauri converts via the asset protocol):
\`\`\`mdx
<Image
  src="/Users/me/screenshots/run-output.png"
  alt="Run output screenshot"
  caption="Screenshot captured during the run"
/>
\`\`\`

External URL:
\`\`\`mdx
<Image
  src="https://www.reuters.com/resizer/v2/IE6BAWVND5PU7EY6HYDE2HW6BQ.jpg?auth=1691d92b238898eaddba8b2139c3ca2634f15ef155ae124a1a85b905e4c36db6&width=720&quality=80"
  alt="Reuters news photo"
  caption="Fetched directly by the webview"
/>
\`\`\`

Base64 data URI (inline — no network or filesystem access). Small icons need an explicit size to override the 540 px default:
\`\`\`mdx
<Image
  src="data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Ccircle cx='32' cy='32' r='28' fill='%236366f1'/%3E%3Cpath d='M20 32l8 8 16-16' stroke='white' stroke-width='4' fill='none' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E"
  alt="Inline check icon"
  width={64}
  height={64}
/>
\`\`\`

---

### Callout
Styled alert boxes for highlighting important information.

**Props:**
| Prop | Type | Default | Description |
|------|------|---------|-------------|
| type | \`"info" \\| "warning" \\| "error" \\| "success"\` | \`"info"\` | Visual style |
| variant | \`"block" \\| "tooltip"\` | \`"block"\` | \`block\` = full-width panel; \`tooltip\` = inline icon with hover popover |
| title | \`string\` | — | Optional heading |
| label | \`string\` | — | Inline trigger text (tooltip variant only) |
| children | \`ReactNode\` | — | Content |

Use the **tooltip** variant for asides that shouldn't interrupt the flow — jargon definitions, footnotes, optional context. It renders as a small inline trigger that reveals the content on hover or focus.

**Examples:**

\`\`\`mdx
<Callout type="success" title="All tests passed">
  14 of 14 test suites passed with 0 failures.
</Callout>

<Callout type="warning">
  Token usage exceeded 80% of the configured limit.
</Callout>

The model used <Callout type="info" variant="tooltip" label="RLHF">Reinforcement Learning from Human Feedback — humans rate model outputs to guide behavior.</Callout> during fine-tuning.
\`\`\`

---

### Card
Generic bordered container with optional title and description. Use to group related content visually — pair with \`Grid\` to lay out side-by-side panels.

**Props:**
| Prop | Type | Default | Description |
|------|------|---------|-------------|
| title | \`string\` | — | Optional heading |
| description | \`string\` | — | Optional subtitle below the title |
| children | \`ReactNode\` | — | Card body |

**Example:**

\`\`\`mdx
<Card title="Run Summary" description="Last 24 hours">
  All 7 runs completed successfully. No guardian flags raised.
</Card>
\`\`\`

---

### Grid / GridItem
Simple 12-column layout for partial-width and side-by-side content. Modeled after the Material UI Grid convention but with a single viewport — \`span\` is a number from 1 to 12, no responsive breakpoints.

**Grid Props:**
| Prop | Type | Default | Description |
|------|------|---------|-------------|
| gap | \`2 \\| 3 \\| 4 \\| 6 \\| 8\` | \`4\` | Spacing between items (Tailwind units) |
| children | \`ReactNode\` | — | \`GridItem\` children |

**GridItem Props:**
| Prop | Type | Default | Description |
|------|------|---------|-------------|
| span | \`1..12\` | \`12\` | Number of columns the item occupies |
| children | \`ReactNode\` | — | Item content |

**Example:**

\`\`\`mdx
<Grid>
  <GridItem span={6}>
    <Card title="Latency">Median: 1.8s</Card>
  </GridItem>
  <GridItem span={6}>
    <Card title="Cost">Total: $0.34</Card>
  </GridItem>
</Grid>

<Grid gap={6}>
  <GridItem span={4}>
    <Card title="Sidebar">Filters and settings.</Card>
  </GridItem>
  <GridItem span={8}>
    <Card title="Main">Primary content area.</Card>
  </GridItem>
</Grid>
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
  Styled alert boxes. Add \`variant="tooltip" label="TERM"\` for inline hover popovers (good for jargon, asides, optional context).

- **MetricCard** / **MetricGrid** — \`<MetricGrid columns={3}><MetricCard label="..." value={...} trend="..." trendDirection="up|down" /></MetricGrid>\`
  KPI widgets.

- **Card** — \`<Card title="..." description="...">content</Card>\`
  Generic bordered container. Use to group related content.

- **Grid** / **GridItem** — \`<Grid gap={4}><GridItem span={6}>left</GridItem><GridItem span={6}>right</GridItem></Grid>\`
  12-column layout for partial-width / side-by-side content. \`span\` is 1–12.

- **Image** — \`<Image src="..." alt="..." caption="..." width={540} height={...} fit="contain|cover|fill" align="center|left|right" rounded={true} />\`
  Display an image. \`src\` is auto-classified into one of three modes:
  - **External URL**: \`<Image src="https://example.com/photo.jpg" alt="..." />\`
  - **Local file** (absolute path; routed through Tauri's asset protocol): \`<Image src="/Users/me/screenshots/run.png" alt="..." />\`
  - **Base64 data URI** (inline; no network or filesystem needed): \`<Image src="data:image/png;base64,iVBORw0KGgo..." alt="..." />\`
  Default width is **540 px** — omit \`width\` for typical photos/screenshots, override with a smaller value (e.g. \`width={64}\`) for icons/thumbnails or a larger value for hero images. Use a real source — never invent a URL or path.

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
  category: "chart" | "table" | "code" | "diagram" | "callout" | "metric" | "image" | "layout" | "composite";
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
</Callout>

Hover or focus this inline <Callout type="info" variant="tooltip" label="tooltip callout">Tooltip-variant callouts keep asides out of the main flow. Use for jargon, footnotes, or optional context.</Callout> to see the popover.`,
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
    id: "image-public",
    title: "Image (Bundled Asset, Default Size)",
    description: "File served from public/ at the default 540 px width",
    category: "image",
    source: `<Image
  src="/haptic-loading-sm.png"
  alt="Haptic loading splash"
  caption="No width specified → renders at the 540 px default"
/>`,
  },
  {
    id: "image-url",
    title: "Image (External URL)",
    description: "Loaded from an http(s) URL at default size",
    category: "image",
    source: `<Image
  src="https://www.reuters.com/resizer/v2/IE6BAWVND5PU7EY6HYDE2HW6BQ.jpg?auth=1691d92b238898eaddba8b2139c3ca2634f15ef155ae124a1a85b905e4c36db6&width=720&quality=80"
  alt="Reuters news photo"
  caption="External URL — fetched directly by the webview"
/>`,
  },
  {
    id: "image-custom-size",
    title: "Image (Custom Width)",
    description: "Override the default with width={300}",
    category: "image",
    source: `<Image
  src="/haptic-loading-sm.png"
  alt="Haptic loading splash"
  caption="Same image rendered at width={300}"
  width={300}
/>`,
  },
  {
    id: "image-base64",
    title: "Image (Base64 Data URI)",
    description: "Inline image — no network or filesystem access required",
    category: "image",
    source: `<Image
  src="data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 200 100'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' x2='1'%3E%3Cstop offset='0' stop-color='%236366f1'/%3E%3Cstop offset='1' stop-color='%2310b981'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='200' height='100' fill='url(%23g)' rx='8'/%3E%3Ctext x='100' y='58' text-anchor='middle' font-family='sans-serif' font-size='20' fill='white' font-weight='600'%3EBase64 SVG%3C/text%3E%3C/svg%3E"
  alt="Inline gradient SVG"
  caption="data: URI — small icons override the default with an explicit width"
  width={300}
/>`,
  },
  {
    id: "card-basic",
    title: "Card",
    description: "Bordered container with optional title and description",
    category: "layout",
    source: `<Card title="Run Summary" description="Last 24 hours">
  All 7 runs completed successfully. Median latency: 2.1s. No guardian flags raised.
</Card>`,
  },
  {
    id: "grid-side-by-side",
    title: "Grid (Side-by-Side)",
    description: "Two equal columns using span={6} + span={6}",
    category: "layout",
    source: `<Grid>
  <GridItem span={6}>
    <Card title="Latency">
      Median: 1.8s &middot; p95: 4.2s
    </Card>
  </GridItem>
  <GridItem span={6}>
    <Card title="Cost">
      Total: $0.34 &middot; Per run: $0.05
    </Card>
  </GridItem>
</Grid>`,
  },
  {
    id: "grid-asymmetric",
    title: "Grid (Sidebar + Main)",
    description: "Asymmetric layout using span={4} + span={8}",
    category: "layout",
    source: `<Grid gap={6}>
  <GridItem span={4}>
    <Card title="Filters">
      - Model: all
      - Status: success
      - Range: 24h
    </Card>
  </GridItem>
  <GridItem span={8}>
    <Card title="Results">
      <DataTable
        data={[
          { run: "r-001", model: "Claude", tokens: 4600, cost: 0.18 },
          { run: "r-002", model: "GPT-4o", tokens: 3080, cost: 0.09 },
          { run: "r-003", model: "Gemini", tokens: 3900, cost: 0.07 },
        ]}
      />
    </Card>
  </GridItem>
</Grid>`,
  },
  {
    id: "grid-thirds",
    title: "Grid (Three Columns)",
    description: "Three equal columns using three span={4} items",
    category: "layout",
    source: `<Grid>
  <GridItem span={4}>
    <Card title="Input">User prompt and configured tools.</Card>
  </GridItem>
  <GridItem span={4}>
    <Card title="Process">Guardian, LLM, and tool runner.</Card>
  </GridItem>
  <GridItem span={4}>
    <Card title="Output">Final MDX report.</Card>
  </GridItem>
</Grid>`,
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
