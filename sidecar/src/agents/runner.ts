/**
 * Run Lifecycle Orchestrator — manages the full lifecycle of an agent run:
 * config → adapter selection → multi-turn tool use loop → metrics → completion.
 */

import { emitEvent } from "../rpc";
import { getAdapter } from "./registry";
import { withGuardian } from "../guardian/monitor";
import { saveRun, loadRun } from "../storage/runs";
import { loadWorkspace } from "../storage/workspaces";
import { mcpManager } from "../mcp/client";
import { setupRunWorkspace } from "../storage/runWorkspace";
import type {
  AdapterRunOptions,
  AdapterEvent,
  AdapterMessage,
  AdapterToolCall,
  ToolDefinitionForAdapter,
} from "./adapter";
import type {
  AgentRun,
  RunConfig,
  McpServerConfig,
  TraceEvent,
} from "../../../shared/types/models";

// ── Types ────────────────────────────────────────────────────────────

export interface StartRunParams {
  config: RunConfig;
  workspaceId: string;
  apiKey?: string;
  /** User-defined label for this run. */
  label?: string;
  /** Skill contents to inject into the user prompt. */
  skillContents?: string[];
  /** MCP server configs from workspace settings — auto-connected if not already. */
  mcpServerConfigs?: Record<string, McpServerConfig>;
}

const DEFAULT_MAX_TOOL_TURNS = 25;

// ── Text-embedded tool call extraction ──────────────────────────────
//
// Models don't always use the structured tool_calls wire format. Local
// and thinking models frequently emit tool calls as text (XML, JSON,
// etc.). Rather than coupling this to specific adapters we define a
// declarative set of patterns the runner tries as a fallback.

import { TEXT_TOOL_CALL_PATTERNS } from "./textToolCalls";

interface ExtractedToolCall {
  name: string;
  input: Record<string, unknown>;
}

/**
 * Run every registered pattern against `text`, return all extracted
 * tool calls. Patterns are tried in order; all matches are collected.
 */
function extractTextToolCalls(
  text: string,
  availableTools?: Set<string>,
): ExtractedToolCall[] {
  const calls: ExtractedToolCall[] = [];

  for (const pattern of TEXT_TOOL_CALL_PATTERNS) {
    for (const call of pattern.extract(text)) {
      // Only accept calls to tools we actually have
      if (availableTools && !availableTools.has(call.name)) continue;
      calls.push(call);
    }
  }

  return calls;
}

// ── Escalation ───────────────────────────────────────────────────────

/** Pending escalation approvals: runId+toolCallId → resolver */
const pendingEscalations = new Map<string, {
  resolve: (approved: boolean) => void;
}>();

function escalationKey(runId: string, toolCallId: string): string {
  return `${runId}:${toolCallId}`;
}

/**
 * Called by the RPC layer when the user approves or denies an escalated tool call.
 */
export function resolveEscalation(runId: string, toolCallId: string, approved: boolean): boolean {
  const key = escalationKey(runId, toolCallId);
  const pending = pendingEscalations.get(key);
  if (!pending) return false;
  pending.resolve(approved);
  pendingEscalations.delete(key);
  return true;
}

/**
 * Wait for user to approve/deny an escalated tool call.
 * Returns true if approved, false if denied.
 */
function waitForEscalationApproval(runId: string, toolCallId: string, signal: AbortSignal): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const key = escalationKey(runId, toolCallId);
    pendingEscalations.set(key, { resolve });

    // If the run is aborted while waiting, deny the escalation
    const onAbort = () => {
      if (pendingEscalations.has(key)) {
        pendingEscalations.delete(key);
        resolve(false);
      }
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

// ── Active runs ──────────────────────────────────────────────────────

const activeAbortControllers = new Map<string, AbortController>();

/** In-flight runs keyed by id — lets metadata edits flow into the live run. */
const activeRuns = new Map<string, AgentRun>();

/**
 * Apply user-edited metadata (label, tags, rating, annotations) to a run
 * that's still in flight. Returns the updated run, or null if not active.
 * Persistent storage (disk) is the caller's responsibility.
 */
export function patchActiveRun(
  runId: string,
  updates: {
    label?: string;
    tags?: string[];
    qualityRating?: number | null;
    annotations?: AgentRun["annotations"];
  },
): AgentRun | null {
  const run = activeRuns.get(runId);
  if (!run) return null;
  if (updates.label !== undefined) run.label = updates.label;
  if (updates.tags !== undefined) run.tags = updates.tags;
  if (updates.qualityRating !== undefined) run.qualityRating = updates.qualityRating;
  if (updates.annotations !== undefined) run.annotations = updates.annotations;
  return run;
}

// ── Runner ───────────────────────────────────────────────────────────

export async function startRun(params: StartRunParams): Promise<AgentRun> {
  const { config, workspaceId, apiKey, label, skillContents, mcpServerConfigs } = params;

  const adapter = getAdapter(config.providerId);
  if (!adapter) {
    throw new Error(`No adapter registered for provider: ${config.providerId}`);
  }

  const runId = crypto.randomUUID();
  const now = new Date().toISOString();

  const run: AgentRun = {
    id: runId,
    workspaceId,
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
    label: label ?? "",
  };

  const abortController = new AbortController();
  activeAbortControllers.set(runId, abortController);
  activeRuns.set(runId, run);

  // Emit run started
  emitEvent("run:started", { runId, config });

  // Run in background — don't await here
  processRun(run, adapter, apiKey, config.systemPrompt, skillContents, mcpServerConfigs, abortController).catch(
    (err) => {
      run.status = "failed";
      run.completedAt = new Date().toISOString();
      emitEvent("run:error", {
        runId,
        error: err instanceof Error ? err.message : "Unknown error",
      });
      emitEvent("run:completed", { runId, run });
      activeAbortControllers.delete(runId);
      activeRuns.delete(runId);
    },
  );

  return run;
}

export interface ContinueRunParams {
  runId: string;
  prompt: string;
  apiKey?: string;
}

/**
 * Continue a finished run with a follow-up user message. API-provider runs
 * replay the persisted conversation; claude-cli runs resume their CLI
 * session (--resume) with just the new message.
 */
export async function continueRun(params: ContinueRunParams): Promise<AgentRun> {
  const { runId, prompt, apiKey } = params;
  if (activeRuns.has(runId)) {
    throw new Error("Run is still in progress");
  }

  const run = await loadRun(runId);
  if (!run) throw new Error(`Run not found: ${runId}`);
  if (run.status === "running" || run.status === "pending") {
    throw new Error("Run is still in progress");
  }

  const adapter = getAdapter(run.config.providerId);
  if (!adapter) throw new Error(`Unknown provider: ${run.config.providerId}`);

  const executesOwnTools = adapter.info?.executesOwnTools === true;
  if (executesOwnTools && !run.sessionId) {
    throw new Error(
      "This run predates session tracking and can't be continued — re-run it instead.",
    );
  }
  if (!executesOwnTools && (!run.messages || run.messages.length === 0)) {
    throw new Error(
      "This run predates conversation persistence and can't be continued — re-run it instead.",
    );
  }

  run.messages = run.messages ?? [];
  run.messages.push({ role: "user", content: prompt });
  run.status = "running";
  run.completedAt = null;

  // MCP workspace configs aren't persisted on the run — reload them.
  let mcpServerConfigs: Record<string, McpServerConfig> | undefined;
  if (run.workspaceId) {
    const ws = await loadWorkspace(run.workspaceId).catch(() => null);
    mcpServerConfigs = ws?.settings.mcpServers;
  }

  const abortController = new AbortController();
  activeAbortControllers.set(runId, abortController);
  activeRuns.set(runId, run);

  emitEvent("run:started", { runId, config: run.config });

  processRun(
    run,
    adapter,
    apiKey,
    run.config.systemPrompt,
    undefined,
    mcpServerConfigs,
    abortController,
    true,
  ).catch((err) => {
    run.status = "failed";
    run.completedAt = new Date().toISOString();
    emitEvent("run:error", {
      runId,
      error: err instanceof Error ? err.message : "Unknown error",
    });
    emitEvent("run:completed", { runId, run });
    activeAbortControllers.delete(runId);
    activeRuns.delete(runId);
  });

  return run;
}

async function processRun(
  run: AgentRun,
  adapter: {
    info?: { executesOwnTools?: boolean };
    run(options: AdapterRunOptions): AsyncGenerator<AdapterEvent>;
  },
  apiKey: string | undefined,
  systemPrompt: string | undefined,
  skillContents: string[] | undefined,
  mcpServerConfigs: Record<string, McpServerConfig> | undefined,
  abortController: AbortController,
  /** True when resuming a completed run with a follow-up message. */
  continuation = false,
): Promise<void> {
  const startTime = Date.now();
  const maxTurns = run.config.maxToolTurns ?? DEFAULT_MAX_TOOL_TURNS;

  // Set up run workspace if input files were provided (initial turn only —
  // a continued run keeps the workspace staged by its first turn).
  let workspaceContext = "";
  if (!continuation && run.config.inputFiles && run.config.inputFiles.length > 0) {
    try {
      const workspacePath = await setupRunWorkspace(
        run.id,
        run.config.inputFiles,
        run.config.inplace ?? false,
      );
      run.runWorkspacePath = workspacePath;
      const fileList = run.config.inputFiles.map((f) => `  - ${f.path}`).join("\n");
      workspaceContext = [
        `\n\n## Input Files`,
        `The following files have been staged in your working directory: ${workspacePath}`,
        fileList,
        `Use the filesystem tools to read and modify files in this directory.`,
        run.config.inplace
          ? `This is an in-place modification run. Your changes will be reviewed before being applied back to the originals.`
          : ``,
      ].filter(Boolean).join("\n");
    } catch (err) {
      console.error("[runner] Failed to set up run workspace:", err);
    }
  }

  const fullSystemPrompt = (systemPrompt ?? "") + workspaceContext;

  // Build user message: skill instructions + user prompt
  let userContent = run.config.prompt;
  if (skillContents && skillContents.length > 0) {
    const skillBlock = skillContents
      .map((s, i) => `<skill${skillContents.length > 1 ? ` index="${i + 1}"` : ""}>\n${s}\n</skill>`)
      .join("\n\n");
    userContent = [
      `IMPORTANT: The <skill> blocks below describe your OUTPUT FORMAT. They contain MDX component references (like <AgentChart>, <DataTable>, <MetricGrid>, etc.) that you should write directly into your text response as MDX markup. These are NOT tools to call — do NOT attempt to use them as tool calls. Write them as inline MDX/JSX tags in your response text.`,
      "",
      skillBlock,
      "",
      "---",
      "",
      `User prompt: ${run.config.prompt}`,
    ].join("\n");
  }

  // Auto-connect enabled MCP servers that aren't already connected.
  // Checks both workspace configs and builtin servers (e.g. playwright).
  const enabledServers = run.config.enabledServers;
  const { BUILTIN_MCP_SERVERS } = await import("../../index");
  const allConfigs: Record<string, import("../../../shared/types/models").McpServerConfig> = {
    ...BUILTIN_MCP_SERVERS,
    ...mcpServerConfigs,
  };
  console.error(`[runner] mcpServerConfigs keys: [${Object.keys(allConfigs).join(", ")}]`);

  // Adapters whose runtime executes tools itself (claude-cli) get the enabled
  // server configs and spawn their own connections — connecting here would
  // just start orphan subprocesses the run never talks to. Native in-process
  // tools (fetch/filesystem/awareness) have no spawnable config, so they
  // can't be forwarded and are skipped for such adapters.
  const executesOwnTools = adapter.info?.executesOwnTools === true;
  let tools: ToolDefinitionForAdapter[] = [];
  let mcpServersForAdapter: Record<string, McpServerConfig> | undefined;

  if (executesOwnTools) {
    mcpServersForAdapter = Object.fromEntries(
      Object.entries(allConfigs).filter(
        ([id, config]) =>
          config.enabled !== false &&
          (!enabledServers || enabledServers.includes(id)),
      ),
    );
    console.error(
      `[runner] Adapter executes its own tools; forwarding MCP servers: [${Object.keys(mcpServersForAdapter).join(", ")}]`,
    );
  } else {
    const serversToConnect = enabledServers ?? Object.keys(allConfigs);
    for (const serverId of serversToConnect) {
      const config = allConfigs[serverId];
      if (!config) continue;
      if (config.enabled === false) {
        console.error(`[runner] Skipping disabled MCP server: ${serverId}`);
        continue;
      }
      if (!mcpManager.isConnected(serverId)) {
        try {
          console.error(`[runner] Auto-connecting MCP server: ${serverId}`);
          await mcpManager.connect(serverId, config);
        } catch (err) {
          console.error(`[runner] Failed to connect MCP server ${serverId}:`, err);
        }
      }
    }

    // Collect tools from connected MCP servers
    const connectedIds = mcpManager.getConnectedServerIds();
    console.error(`[runner] Connected MCP servers: [${connectedIds.join(", ")}]`);
    console.error(`[runner] Enabled servers from config: ${enabledServers ? `[${enabledServers.join(", ")}]` : "(all)"}`);
    const mcpTools = mcpManager.listTools(enabledServers);
    console.error(`[runner] MCP tools available: ${mcpTools.length} (${mcpTools.map(t => t.name).join(", ")})`);
    tools = mcpTools.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
    }));
  }

  // Prepend tool awareness to the system prompt so the model knows to use them.
  // Without this, models fall back on training data beliefs ("I can't access the internet").
  let effectiveSystemPrompt = fullSystemPrompt;
  if (tools.length > 0) {
    const toolList = tools.map((t) => `- ${t.name}: ${t.description}`).join("\n");
    const toolSection = [
      "## Available Tools",
      "You have access to the following tools. Use them whenever they are relevant — do NOT say you cannot perform an action if a tool exists for it.",
      toolList,
      "Always prefer calling a tool over guessing or fabricating information.",
    ].join("\n");
    effectiveSystemPrompt = effectiveSystemPrompt
      ? `${toolSection}\n\n${effectiveSystemPrompt}`
      : toolSection;
  }

  // Conversation history for multi-turn. On continuation the persisted
  // history (already ending with the follow-up user message) is reused;
  // it's kept on the run object so every turn is persisted by saveRun.
  const messages: AdapterMessage[] =
    continuation && run.messages && run.messages.length > 0
      ? (run.messages as AdapterMessage[])
      : [{ role: "user", content: userContent }];
  run.messages = messages;

  // Pin a session id for adapters with their own session store (claude-cli)
  // so the session can be resumed later. The run id is already a UUID.
  if (executesOwnTools && !run.sessionId) {
    run.sessionId = run.id;
  }

  // Visually separate continuation turns in the accumulated output.
  if (continuation && run.output.raw.trim()) {
    const lastUser = messages[messages.length - 1];
    const sep = `\n\n---\n\n> **Follow-up:** ${lastUser?.content ?? ""}\n\n`;
    run.output.raw += sep;
    const chunk = { content: sep, timestamp: new Date().toISOString() };
    run.output.chunks.push(chunk);
    emitEvent("run:output_chunk", { runId: run.id, chunk });
  }

  let turn = 0;

  try {
    while (turn < maxTurns) {
      if (abortController.signal.aborted) break;

      turn++;

      const adapterOptions: AdapterRunOptions = {
        apiKey,
        model: run.config.modelId,
        messages: [...messages],
        systemPrompt: effectiveSystemPrompt,
        temperature: run.config.temperature,
        maxTokens: run.config.maxTokens,
        baseUrl: run.config.baseUrl || undefined,
        signal: abortController.signal,
        ...(tools.length > 0 && { tools }),
        ...(run.config.effort && { effort: run.config.effort }),
        ...(run.config.chromeIntegration && { chromeIntegration: true }),
        ...(mcpServersForAdapter &&
          Object.keys(mcpServersForAdapter).length > 0 && {
            mcpServers: mcpServersForAdapter,
          }),
        ...(executesOwnTools &&
          run.sessionId &&
          (continuation
            ? { resumeSessionId: run.sessionId }
            : { sessionId: run.sessionId })),
      };

      // Stream adapter output through guardian
      const rawStream = adapter.run(adapterOptions);
      const guardedStream = withGuardian(run.id, rawStream);

      // Collect events from this turn
      let assistantText = "";
      const pendingToolCalls: AdapterToolCall[] = [];
      const escalatedToolCallIds = new Set<string>();
      let hadError = false;

      for await (const event of guardedStream) {
        handleEvent(run, event);

        switch (event.type) {
          case "text":
            assistantText += event.content ?? "";
            break;

          case "tool_call": {
            // If guardian blocked this tool call, the event type becomes "error"
            // (handled in withGuardian), so we only see allowed/flagged calls here
            if (event.toolCallId && event.toolName) {
              pendingToolCalls.push({
                id: event.toolCallId,
                name: event.toolName,
                input: event.toolInput ?? {},
              });
              // Track escalated tool calls — these need user approval before execution
              if (event.guardianResult?.decision === "Escalate") {
                escalatedToolCallIds.add(event.toolCallId);
              }
            }
            break;
          }

          case "tool_call_observed":
            // Adapter executed this tool itself (e.g. Claude CLI). Trace
            // it via handleEvent but do NOT add to pendingToolCalls — the
            // runner must not re-execute it via MCP.
            break;

          case "error":
            hadError = true;
            break;

          case "done": {
            break;
          }
        }
      }

      // If the model emitted no structured tool calls, check whether it
      // wrote tool calls as text in its response. This is common with
      // thinking models that embed calls in <think> blocks or use
      // non-standard formats. We only accept calls to tools we actually
      // have, preventing hallucinated tool names from causing errors.
      if (pendingToolCalls.length === 0 && !hadError) {
        const availableToolNames = new Set(tools.map((t) => t.name));
        const textCalls = extractTextToolCalls(assistantText, availableToolNames);
        if (textCalls.length > 0) {
          console.error(
            `[runner] Extracted ${textCalls.length} tool call(s) from text: ${textCalls.map((c) => c.name).join(", ")}`,
          );
          for (const tc of textCalls) {
            pendingToolCalls.push({
              id: crypto.randomUUID(),
              name: tc.name,
              input: tc.input,
            });
          }
          // Strip the raw tool call markup from the assistant text so it
          // doesn't get echoed back into the conversation history
          assistantText = assistantText
            .replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, "")
            .trim();
        }
      }

      // Add assistant message to conversation history
      if (assistantText || pendingToolCalls.length > 0) {
        messages.push({
          role: "assistant",
          content: assistantText,
          ...(pendingToolCalls.length > 0 && { toolCalls: pendingToolCalls }),
        });
      }

      // Continue the loop as long as the model emitted tool calls.
      // stopReason is unreliable across local providers — tool call presence is the authoritative signal.
      if (pendingToolCalls.length === 0 || hadError) {
        break;
      }

      // Execute tool calls via MCP and append results
      for (const tc of pendingToolCalls) {
        if (abortController.signal.aborted) break;

        // If this tool call was escalated, pause and wait for user approval
        if (escalatedToolCallIds.has(tc.id)) {
          emitEvent("run:escalation_required", {
            runId: run.id,
            toolCallId: tc.id,
            toolName: tc.name,
            toolInput: tc.input,
          });

          const approved = await waitForEscalationApproval(
            run.id,
            tc.id,
            abortController.signal,
          );

          if (!approved) {
            // User denied — add a denial result and skip this tool call
            emitEvent("run:escalation_denied", {
              runId: run.id,
              toolCallId: tc.id,
            });
            messages.push({
              role: "tool",
              content: "Tool execution denied by user (escalation rejected).",
              toolCallId: tc.id,
            });
            continue;
          }

          emitEvent("run:escalation_approved", {
            runId: run.id,
            toolCallId: tc.id,
          });
        }

        const callStart = Date.now();
        console.error(`[runner] tool_call: ${tc.name}(${JSON.stringify(tc.input).slice(0, 200)})`);
        emitEvent("run:tool_executing", {
          runId: run.id,
          toolCallId: tc.id,
          toolName: tc.name,
        });

        const result = await mcpManager.callTool(tc.name, tc.input);
        const callDuration = Date.now() - callStart;
        console.error(`[runner] tool_result: ${tc.name} (${callDuration}ms, error=${result.isError}, len=${result.content.length})`);
        console.error(`[runner] tool_result_preview: ${result.content.slice(0, 300)}`);

        // Record tool result in trace
        const trace: TraceEvent = {
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          type: "tool_result",
          name: tc.name,
          input: tc.input,
          output: result.content,
          durationMs: callDuration,
        };
        run.trace.push(trace);
        emitEvent("run:trace_event", { runId: run.id, trace });

        // Emit result event for the frontend
        emitEvent("run:tool_result", {
          runId: run.id,
          toolCallId: tc.id,
          toolName: tc.name,
          result: result.content,
          isError: result.isError,
          durationMs: callDuration,
        });

        // Add tool result to conversation for next turn
        messages.push({
          role: "tool",
          content: result.content,
          toolCallId: tc.id,
        });
      }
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
  runReasoningState.delete(run.id);
  activeRuns.delete(run.id);

  // Persist completed run to disk
  saveRun(run).catch((err) => {
    console.error("[runner] Failed to persist run:", err);
  });

  emitEvent("run:completed", { runId: run.id, run });
}

/** Track whether the current run is mid-reasoning block. */
const runReasoningState = new Map<string, boolean>();

function handleEvent(run: AgentRun, event: AdapterEvent): void {
  const now = new Date().toISOString();

  switch (event.type) {
    case "text": {
      let text = event.content ?? "";
      const wasReasoning = runReasoningState.get(run.id) ?? false;

      if (event.reasoning) {
        // Entering reasoning — emit opening tag on first reasoning chunk
        if (!wasReasoning) {
          text = "<think>" + text;
          runReasoningState.set(run.id, true);
        }
      } else {
        // Regular content — close reasoning block if we were in one
        if (wasReasoning) {
          text = "</think>" + text;
          runReasoningState.set(run.id, false);
        }
      }

      const chunk = { content: text, timestamp: now };
      run.output.chunks.push(chunk);
      run.output.raw += text;
      emitEvent("run:output_chunk", { runId: run.id, chunk });
      break;
    }

    case "tool_call": {
      // Close reasoning block if still open
      if (runReasoningState.get(run.id)) {
        const closeChunk = { content: "</think>", timestamp: now };
        run.output.chunks.push(closeChunk);
        run.output.raw += "</think>";
        emitEvent("run:output_chunk", { runId: run.id, chunk: closeChunk });
        runReasoningState.set(run.id, false);
      }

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

    case "tool_call_observed": {
      // Same trace bookkeeping as tool_call, minus guardian (the adapter
      // already executed the tool — we have no opportunity to gate it).
      if (runReasoningState.get(run.id)) {
        const closeChunk = { content: "</think>", timestamp: now };
        run.output.chunks.push(closeChunk);
        run.output.raw += "</think>";
        emitEvent("run:output_chunk", { runId: run.id, chunk: closeChunk });
        runReasoningState.set(run.id, false);
      }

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
      // Close reasoning block if still open
      if (runReasoningState.get(run.id)) {
        const closeChunk = { content: "</think>", timestamp: now };
        run.output.chunks.push(closeChunk);
        run.output.raw += "</think>";
        emitEvent("run:output_chunk", { runId: run.id, chunk: closeChunk });
        runReasoningState.set(run.id, false);
      }

      // Accumulate usage stats across turns
      try {
        const stats = JSON.parse(event.content ?? "{}");
        if (stats.inputTokens) {
          run.metrics.totalTokensInput += stats.inputTokens;
          run.metrics.totalTokensOutput += stats.outputTokens ?? 0;
          run.metrics.totalTokens =
            run.metrics.totalTokensInput + run.metrics.totalTokensOutput;

          // Adapters that report cost directly (e.g. Claude CLI) override
          // the per-token estimate, since they know what was actually charged.
          if (typeof stats.costUsd === "number") {
            run.metrics.estimatedCostUsd = stats.costUsd;
          } else {
            const model = getAdapter(run.config.providerId)?.info.models.find(
              (m) => m.id === run.config.modelId,
            );
            if (model) {
              run.metrics.estimatedCostUsd =
                run.metrics.totalTokensInput * model.costPerInputToken +
                run.metrics.totalTokensOutput * model.costPerOutputToken;
            }
          }
        }

        // Surface permission denials (Claude CLI) as visible trace entries
        if (Array.isArray(stats.permissionDenials) && stats.permissionDenials.length > 0) {
          for (const denial of stats.permissionDenials) {
            const trace: TraceEvent = {
              id: crypto.randomUUID(),
              timestamp: now,
              type: "error",
              name: "permission_denied",
              input: denial?.tool_input,
              output: `Tool denied by permission policy: ${denial?.tool_name ?? "unknown"}`,
              durationMs: 0,
            };
            run.trace.push(trace);
            emitEvent("run:trace_event", { runId: run.id, trace });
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
