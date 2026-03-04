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

Interactive node-and-edge diagrams with automatic layout. Nodes are draggable.

Props:
- nodes: array of { id, label, type?: "input" | "output" | "default" } (required)
- edges: array of { from, to, label?, animated? } (required)
- title: string (optional)
- direction: "TB" | "LR" (default: "TB")
- height: number (default: 400)

Node types affect styling. Animated edges show a moving dash pattern.

```
<AgentDiagram
  title="Pipeline"
  direction="LR"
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
