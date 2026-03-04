#!/usr/bin/env bun
/**
 * Self-validation script for the MDX rendering pipeline.
 *
 * Compiles known-good MDX through the exact same @mdx-js/mdx evaluate()
 * pipeline the app uses. Also validates all gallery examples.
 *
 * Run: bun scripts/validate-mdx-pipeline.ts
 */

import { evaluate } from "@mdx-js/mdx";
import * as runtime from "react/jsx-runtime";
import { GALLERY_EXAMPLES } from "../shared/componentRef";

// Known-good MDX that exercises every component
const VALIDATION_MDX = `# Agent Benchmark Report

## Summary

<MetricGrid columns={4}>
  <MetricCard label="Models Tested" value={4} />
  <MetricCard label="Total Tokens" value={18420} trend="+8%" trendDirection="up" />
  <MetricCard label="Avg Cost" value="$0.12" trend="-15%" trendDirection="down" />
  <MetricCard label="Test Cases" value={24} />
</MetricGrid>

## Performance Comparison

<AgentChart
  type="bar"
  title="Token Usage by Model"
  data={[
    { name: "Claude Opus", input: 1250, output: 3800 },
    { name: "GPT-4o", input: 980, output: 2400 },
    { name: "Gemini Pro", input: 1100, output: 3100 },
    { name: "Llama 3.1", input: 1400, output: 4200 },
  ]}
/>

## Cost Trend

<AgentChart
  type="line"
  title="Daily API Spend"
  xKey="date"
  data={[
    { date: "Mon", cost: 0.14 },
    { date: "Tue", cost: 0.09 },
    { date: "Wed", cost: 0.18 },
    { date: "Thu", cost: 0.12 },
    { date: "Fri", cost: 0.07 },
  ]}
/>

## Token Distribution

<AgentChart
  type="pie"
  title="Where Tokens Go"
  data={[
    { name: "System Prompt", value: 520 },
    { name: "User Input", value: 180 },
    { name: "Reasoning", value: 3400 },
    { name: "Tool Calls", value: 1200 },
    { name: "Final Output", value: 2100 },
  ]}
/>

## Detailed Results

<DataTable
  title="Model Benchmark Scores"
  data={[
    { model: "Claude Opus", accuracy: 96.2, tokens: 5050, cost: 0.21, latency: "2.4s", rating: 4.8 },
    { model: "GPT-4o", accuracy: 91.5, tokens: 3380, cost: 0.11, latency: "1.6s", rating: 4.1 },
    { model: "Gemini Pro", accuracy: 93.1, tokens: 4200, cost: 0.08, latency: "2.0s", rating: 4.3 },
    { model: "Llama 3.1 70B", accuracy: 87.4, tokens: 5600, cost: 0.02, latency: "3.8s", rating: 3.5 },
    { model: "Mixtral 8x7B", accuracy: 82.9, tokens: 4190, cost: 0.01, latency: "2.9s", rating: 3.1 },
  ]}
/>

## Sample Agent Code

\`\`\`typescript
interface BenchmarkConfig {
  models: string[];
  testCases: TestCase[];
  maxTokens: number;
}

async function runBenchmark(config: BenchmarkConfig) {
  const results: BenchmarkResult[] = [];

  for (const model of config.models) {
    const adapter = getAdapter(model);

    for (const testCase of config.testCases) {
      const start = Date.now();
      const output = await adapter.run({
        messages: [{ role: "user", content: testCase.prompt }],
        maxTokens: config.maxTokens,
      });

      results.push({
        model,
        testCase: testCase.id,
        latencyMs: Date.now() - start,
        tokens: output.usage.totalTokens,
        passed: testCase.validate(output.content),
      });
    }
  }

  return results;
}
\`\`\`

## Execution Pipeline

<AgentDiagram
  title="Benchmark Runner Architecture"
  direction="LR"
  nodes={[
    { id: "config", label: "Config", type: "input" },
    { id: "runner", label: "Runner" },
    { id: "adapter", label: "Adapter" },
    { id: "guardian", label: "Guardian" },
    { id: "scorer", label: "Scorer" },
    { id: "report", label: "Report", type: "output" },
  ]}
  edges={[
    { from: "config", to: "runner" },
    { from: "runner", to: "adapter" },
    { from: "adapter", to: "guardian", label: "tool_call" },
    { from: "guardian", to: "adapter", label: "approved", animated: true },
    { from: "adapter", to: "scorer", label: "output" },
    { from: "scorer", to: "report" },
  ]}
/>

## Status

<Callout type="info" title="Benchmark Complete">
  All 4 models successfully processed 24 test cases across 6 categories.
</Callout>

<Callout type="success" title="Top Performer">
  Claude Opus achieved the highest accuracy at 96.2% with an average latency of 2.4s.
</Callout>

<Callout type="warning" title="Cost Alert">
  Claude Opus costs 10x more per token than open-source alternatives.
  Consider Gemini Pro for cost-sensitive workloads (93.1% accuracy at 38% of the cost).
</Callout>

<Callout type="error" title="Llama 3.1 Timeout">
  2 of 24 test cases timed out on Llama 3.1 70B due to the 3.8s average latency.
  Consider increasing the timeout threshold for local models.
</Callout>
`;

let passed = 0;
let failed = 0;

async function testCompile(name: string, source: string): Promise<boolean> {
  try {
    const result = await evaluate(source, {
      ...(runtime as any),
      development: false,
    });

    if (typeof result.default !== "function") {
      console.error(`  FAIL [${name}]: evaluate() returned non-function default export`);
      failed++;
      return false;
    }

    console.log(`  PASS [${name}]`);
    passed++;
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`  FAIL [${name}]: ${msg}`);
    failed++;
    return false;
  }
}

async function main() {
  console.log("MDX Pipeline Validation");
  console.log("=======================\n");

  // 1. Validate the known-good sample output
  console.log("1. Sample validation MDX:");
  await testCompile("VALIDATION_MDX", VALIDATION_MDX);

  // 2. Validate all gallery examples
  console.log(`\n2. Gallery examples (${GALLERY_EXAMPLES.length}):`);
  for (const example of GALLERY_EXAMPLES) {
    await testCompile(example.id, example.source);
  }

  // 3. Edge cases
  console.log("\n3. Edge cases:");
  await testCompile("empty-doc", "# Hello\n\nJust markdown, no components.");
  await testCompile("inline-code", "Some `inline code` and **bold** text.");
  await testCompile("mixed-markdown-jsx",
    '# Report\n\nSome text.\n\n<Callout type="info">Note</Callout>\n\nMore text.'
  );

  // Summary
  console.log(`\n${"=".repeat(40)}`);
  console.log(`Results: ${passed} passed, ${failed} failed`);

  if (failed > 0) {
    console.error("\nValidation FAILED — MDX pipeline has issues.");
    process.exit(1);
  } else {
    console.log("\nValidation PASSED — MDX pipeline is functional.");
    process.exit(0);
  }
}

main();
