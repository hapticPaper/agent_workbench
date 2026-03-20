---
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

```
<AgentChart
  type="bar"
  title="Token Usage"
  data={[
    { name: "Claude", input: 1200, output: 3400 },
    { name: "GPT-4o", input: 980, output: 2100 },
  ]}
/>
```

```
<AgentChart
  type="pie"
  title="Distribution"
  data={[
    { name: "System", value: 450 },
    { name: "User", value: 120 },
    { name: "Assistant", value: 3200 },
  ]}
/>
```

---

## DataTable

Sortable table. Columns auto-detected from object keys.

Props:
- data: array of objects (required) — each object is one row
- columns: array of { key, label?, align? } (optional) — explicit column definitions
- title: string (optional)
- sortable: boolean (default: true)
- striped: boolean (default: true)

```
<DataTable
  title="Model Comparison"
  data={[
    { model: "Claude", tokens: 4600, cost: 0.18, latency: "2.3s" },
    { model: "GPT-4o", tokens: 3080, cost: 0.09, latency: "1.8s" },
  ]}
/>
```

---

## AgentDiagram

Interactive node-and-edge diagrams with rich nodes and automatic layout. Layout is computed from relationships — you never position nodes manually.

**Node props:**
- id: string (required) — unique identifier
- label: string (required) — node title
- type: "input" | "output" | "default" (optional) — colors the header
- description: string (optional) — text block shown in the node body
- attributes: object (optional) — key-value pairs displayed as a list in the node

**Edge props:**
- from, to: string (required) — node ID, or "nodeId.attributeKey" for attribute-level connections
- label: string (optional) — text on the edge
- animated: boolean (optional) — moving dash pattern

**Component props:**
- nodes, edges: arrays (required)
- title: string (optional)
- direction: "TB" | "LR" (default: auto-detected — LR for pipelines, TB for trees)
- spacing: "auto" | "compact" | "normal" | "relaxed" (default: "auto")
- height: number (optional — auto-calculated)

**Badge presets** — append to any attribute value to show a colored pill:

| Tag | Color | Use for |
|-----|-------|---------|
| `#active` | green | Running/healthy |
| `#inactive` | gray | Disabled/stopped |
| `#required` | red | Must be configured |
| `#optional` | gray | Can be omitted |
| `#warning` | amber | Needs attention |
| `#new` | blue | Recently added |
| `#deprecated` | orange | Being phased out |

**Attribute-to-attribute edges** — use dot notation to connect specific attributes between nodes. The renderer creates ports on each attribute and routes the edge between them.

### Common mistakes — DO NOT do these

**Badge presets must be INSIDE the string value, not after it:**
```
// ❌ WRONG — #new is outside the string, causes a syntax error
attributes: { script: "news:fetch" #new }

// ✅ CORRECT — #new is part of the string
attributes: { script: "news:fetch #new" }
```

**Edges must be a separate top-level prop, not nested inside nodes:**
```
// ❌ WRONG — edges inside a node object
nodes={[
  { id: "a", label: "A",
    edges: [{ from: "a", to: "b" }] },
]}

// ✅ CORRECT — edges as a separate prop
nodes={[
  { id: "a", label: "A" },
  { id: "b", label: "B" },
]}
edges={[
  { from: "a", to: "b" },
]}
```

**All attribute values must be strings (not booleans or numbers):**
```
// ❌ WRONG
attributes: { optional: true, port: 8080 }

// ✅ CORRECT
attributes: { optional: "true", port: "8080" }
```

### Examples

Simple pipeline (compact nodes):
```
<AgentDiagram
  title="Pipeline"
  direction="LR"
  spacing="compact"
  nodes={[
    { id: "in", label: "Input", type: "input" },
    { id: "proc", label: "Process" },
    { id: "out", label: "Output", type: "output" },
  ]}
  edges={[
    { from: "in", to: "proc" },
    { from: "proc", to: "out", label: "result", animated: true },
  ]}
/>
```

Rich nodes with descriptions and attributes:
```
<AgentDiagram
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
/>
```

Wide tree (auto spacing handles fan-out):
```
<AgentDiagram
  title="Request Router"
  nodes={[
    { id: "router", label: "Router", type: "input" },
    { id: "auth", label: "Auth" },
    { id: "users", label: "Users" },
    { id: "billing", label: "Billing" },
    { id: "analytics", label: "Analytics" },
    { id: "notifications", label: "Notifications" },
    { id: "response", label: "Response", type: "output" },
  ]}
  edges={[
    { from: "router", to: "auth" },
    { from: "router", to: "users" },
    { from: "router", to: "billing" },
    { from: "router", to: "analytics" },
    { from: "router", to: "notifications" },
    { from: "auth", to: "response" },
    { from: "users", to: "response" },
    { from: "billing", to: "response" },
    { from: "analytics", to: "response" },
    { from: "notifications", to: "response" },
  ]}
/>
```

---

## Callout

Styled alert/info boxes with four types.

Props:
- type: "info" | "warning" | "error" | "success" (default: "info")
- title: string (optional)
- children: content inside the tags

```
<Callout type="success" title="All Passed">
  14 of 14 test cases passed.
</Callout>

<Callout type="warning">
  Token usage approaching limit.
</Callout>
```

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

```
<MetricGrid columns={3}>
  <MetricCard label="Total Tokens" value={12450} />
  <MetricCard label="Cost" value="$0.42" trend="+12%" trendDirection="up" />
  <MetricCard label="Latency" value="2.1s" trend="-0.4s" trendDirection="down" />
</MetricGrid>
```

---

## Code Blocks

Use standard fenced code blocks — all major languages are highlighted via Shiki with a copy button.

````
```typescript
function hello() {
  console.log("Hello");
}
```
````

---

## Rules

1. Output valid MDX directly — no preamble, no wrapping.
2. Do not import anything. All components above are globally available.
3. Data props use JS expression syntax: `data={[{ name: "A", value: 10 }]}`
4. String props use quotes: `title="My Chart"`
5. Mix standard markdown freely with components.
6. For code, use fenced code blocks — not raw `<pre>` tags.
