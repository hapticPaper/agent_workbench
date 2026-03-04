/**
 * Run Lifecycle Orchestrator — manages the full lifecycle of an agent run:
 * config → adapter selection → streaming with guardian → metrics → completion.
 */

import { emitEvent } from "../rpc";
import { getAdapter } from "./registry";
import { withGuardian } from "../guardian/monitor";
import { saveRun } from "../storage/runs";
import type { AdapterRunOptions, AdapterEvent } from "./adapter";
import type {
  AgentRun,
  RunConfig,
  RunMetrics,
  TraceEvent,
} from "../../../shared/types/models";

// ── Types ────────────────────────────────────────────────────────────

export interface StartRunParams {
  config: RunConfig;
  apiKey?: string;
  systemPrompt?: string;
  /** Skill contents to inject into the user prompt. */
  skillContents?: string[];
}

// ── Active runs ──────────────────────────────────────────────────────

const activeAbortControllers = new Map<string, AbortController>();

// ── Runner ───────────────────────────────────────────────────────────

export async function startRun(params: StartRunParams): Promise<AgentRun> {
  const { config, apiKey, systemPrompt, skillContents } = params;

  const adapter = getAdapter(config.providerId);
  if (!adapter) {
    throw new Error(`No adapter registered for provider: ${config.providerId}`);
  }

  const runId = crypto.randomUUID();
  const now = new Date().toISOString();

  const run: AgentRun = {
    id: runId,
    workspaceId: "",
    config,
    status: "running",
    startedAt: now,
    completedAt: null,
    output: { raw: "", chunks: [] },
    trace: [],
    metrics: {
      totalTokensInput: 0,
      totalTokensOutput: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
      wallTimeMs: 0,
      toolCallCount: 0,
      guardianFlagCount: 0,
    },
    tags: [],
    annotations: [],
    qualityRating: null,
  };

  const abortController = new AbortController();
  activeAbortControllers.set(runId, abortController);

  // Emit run started
  emitEvent("run:started", { runId, config });

  // Run in background — don't await here
  processRun(run, adapter, apiKey, systemPrompt, skillContents, abortController).catch(
    (err) => {
      run.status = "failed";
      run.completedAt = new Date().toISOString();
      emitEvent("run:error", {
        runId,
        error: err instanceof Error ? err.message : "Unknown error",
      });
      emitEvent("run:completed", { runId, run });
      activeAbortControllers.delete(runId);
    },
  );

  return run;
}

async function processRun(
  run: AgentRun,
  adapter: { run(options: AdapterRunOptions): AsyncGenerator<AdapterEvent> },
  apiKey: string | undefined,
  systemPrompt: string | undefined,
  skillContents: string[] | undefined,
  abortController: AbortController,
): Promise<void> {
  const startTime = Date.now();

  // System prompt is user-provided (or empty). Component knowledge
  // now comes from the components.md skill selected in the UI.
  const fullSystemPrompt = systemPrompt ?? "";

  // Build user message: skill instructions + user prompt
  let userContent = run.config.prompt;
  if (skillContents && skillContents.length > 0) {
    const skillBlock = skillContents
      .map((s, i) => `<skill${skillContents.length > 1 ? ` index="${i + 1}"` : ""}>\n${s}\n</skill>`)
      .join("\n\n");
    userContent = `${skillBlock}\n\n---\n\nUser prompt: ${run.config.prompt}`;
  }

  const adapterOptions: AdapterRunOptions = {
    apiKey,
    model: run.config.modelId,
    messages: [{ role: "user", content: userContent }],
    systemPrompt: fullSystemPrompt,
    temperature: run.config.temperature,
    maxTokens: run.config.maxTokens,
    signal: abortController.signal,
  };

  // Wrap adapter output with guardian
  const rawStream = adapter.run(adapterOptions);
  const guardedStream = withGuardian(run.id, rawStream);

  try {
    for await (const event of guardedStream) {
      handleEvent(run, event);
    }

    if (run.status === "running") {
      run.status = "completed";
    }
  } catch (err) {
    if (abortController.signal.aborted) {
      run.status = "aborted";
    } else {
      run.status = "failed";
      emitEvent("run:error", {
        runId: run.id,
        error: err instanceof Error ? err.message : "Unknown error",
      });
    }
  }

  run.completedAt = new Date().toISOString();
  run.metrics.wallTimeMs = Date.now() - startTime;
  activeAbortControllers.delete(run.id);

  // Persist completed run to disk
  saveRun(run).catch((err) => {
    console.error("[runner] Failed to persist run:", err);
  });

  emitEvent("run:completed", { runId: run.id, run });
}

function handleEvent(run: AgentRun, event: AdapterEvent): void {
  const now = new Date().toISOString();

  switch (event.type) {
    case "text": {
      const chunk = { content: event.content ?? "", timestamp: now };
      run.output.chunks.push(chunk);
      run.output.raw += event.content ?? "";
      emitEvent("run:output_chunk", { runId: run.id, chunk });
      break;
    }

    case "tool_call": {
      const trace: TraceEvent = {
        id: crypto.randomUUID(),
        timestamp: now,
        type: "tool_call",
        name: event.toolName ?? "unknown",
        input: event.toolInput,
        durationMs: 0,
      };
      run.trace.push(trace);
      run.metrics.toolCallCount++;

      if (event.guardianResult) {
        run.metrics.guardianFlagCount++;
      }

      emitEvent("run:trace_event", { runId: run.id, trace });
      break;
    }

    case "tool_result": {
      const trace: TraceEvent = {
        id: crypto.randomUUID(),
        timestamp: now,
        type: "tool_result",
        name: "",
        output: event.content,
        durationMs: 0,
      };
      run.trace.push(trace);
      emitEvent("run:trace_event", { runId: run.id, trace });
      break;
    }

    case "error": {
      const trace: TraceEvent = {
        id: crypto.randomUUID(),
        timestamp: now,
        type: "error",
        name: "error",
        output: event.content,
        durationMs: 0,
      };
      run.trace.push(trace);
      run.status = "failed";
      emitEvent("run:trace_event", { runId: run.id, trace });
      break;
    }

    case "done": {
      // Parse usage stats from the done event
      try {
        const stats = JSON.parse(event.content ?? "{}");
        if (stats.inputTokens) {
          run.metrics.totalTokensInput = stats.inputTokens;
          run.metrics.totalTokensOutput = stats.outputTokens ?? 0;
          run.metrics.totalTokens =
            run.metrics.totalTokensInput + run.metrics.totalTokensOutput;

          // Estimate cost based on adapter model info
          const model = getAdapter(run.config.providerId)?.info.models.find(
            (m) => m.id === run.config.modelId,
          );
          if (model) {
            run.metrics.estimatedCostUsd =
              run.metrics.totalTokensInput * model.costPerInputToken +
              run.metrics.totalTokensOutput * model.costPerOutputToken;
          }
        }
      } catch {
        // stats parsing failed — not critical
      }

      emitEvent("run:metrics_update", {
        runId: run.id,
        metrics: run.metrics,
      });
      break;
    }
  }
}

// ── Control ──────────────────────────────────────────────────────────

export function abortRun(runId: string): boolean {
  const controller = activeAbortControllers.get(runId);
  if (controller) {
    controller.abort();
    return true;
  }
  return false;
}

export function isRunActive(runId: string): boolean {
  return activeAbortControllers.has(runId);
}
