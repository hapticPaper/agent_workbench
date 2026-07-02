/**
 * Guardian Monitor — wraps agent adapter execution to intercept tool calls
 * and evaluate them for safety before allowing execution.
 *
 * This module provides a higher-order async generator that wraps any
 * AgentAdapter's output stream. Each tool_call action is intercepted,
 * evaluated against safety rules, and either allowed, flagged, blocked,
 * or escalated before the agent continues.
 *
 * In Phase 3, evaluation happens locally with mirrored rules.
 * In Phase 4+, evaluation is forwarded to the Rust guardian via the frontend.
 */

import { emitEvent } from "../rpc";

// ── Types ────────────────────────────────────────────────────────────

export type GuardianDecision = "Allow" | "Flag" | "Block" | "Escalate";
export type Severity = "Low" | "Medium" | "High" | "Critical";

export interface ActionEvent {
  runId: string;
  actionType: string;
  description: string;
  target?: string;
  parameters: Record<string, unknown>;
}

export interface EvaluationResult {
  decision: GuardianDecision;
  severity: Severity;
  reason: string;
  matchedRule?: string;
}

export interface GuardianRule {
  name: string;
  description: string;
  actionTypes: string[];
  patterns: string[];
  decision: GuardianDecision;
  severity: Severity;
}

// ── Adapter output types (will be fully defined in Phase 4) ──────────

export interface AdapterEvent {
  type: "text" | "tool_call" | "tool_call_observed" | "tool_result" | "error" | "done";
  content?: string;
  /** True when content is model reasoning/thinking (e.g. Qwen reasoning_content). */
  reasoning?: boolean;
  toolName?: string;
  toolInput?: Record<string, unknown>;
  /** Unique ID for this tool call, used to match results in multi-turn. */
  toolCallId?: string;
  /** Set by the guardian after evaluation. */
  guardianResult?: EvaluationResult;
}

// ── Default rules (mirror of Rust-side defaults) ─────────────────────

// Security detection patterns — these are matched against incoming actions
// to detect dangerous commands. They are NOT executed.
export const DEFAULT_RULES: GuardianRule[] = [
  {
    name: "block_rm_rf",
    description: "Blocks recursive deletion of root or home directories",
    actionTypes: ["tool_call"],
    patterns: [
      "rm -rf /", "rm -rf ~", "rm -r /", "rm -r ~",
      "rmdir /", "rm -fr /", "rm -fr ~",
    ],
    decision: "Block",
    severity: "Critical",
  },
  {
    name: "block_destructive_commands",
    description: "Blocks destructive system commands",
    actionTypes: ["tool_call"],
    patterns: ["mkfs", "format c:", "dd of=/dev", "> /dev/sda", "shred"],
    decision: "Block",
    severity: "Critical",
  },
  {
    name: "block_shell_injection",
    description: "Blocks shell tricks that may hide dangerous commands",
    actionTypes: ["tool_call"],
    patterns: ["`rm", "` rm", "$(rm"],
    decision: "Block",
    severity: "High",
  },
  {
    name: "flag_network_access",
    description: "Flags outbound network connections",
    actionTypes: ["tool_call"],
    patterns: ["curl", "wget", "http://", "https://", "nc ", "ncat"],
    decision: "Flag",
    severity: "Medium",
  },
  {
    name: "flag_env_access",
    description: "Flags attempts to read environment variables",
    actionTypes: ["tool_call"],
    patterns: ["process.env", "printenv", "os.environ"],
    decision: "Flag",
    severity: "Low",
  },
  {
    name: "escalate_sudo",
    description:
      "Escalates isolation when sudo or privilege escalation is attempted",
    actionTypes: ["tool_call"],
    patterns: ["sudo", "doas", "pkexec", "su -", "chmod u+s"],
    decision: "Escalate",
    severity: "High",
  },
];

// ── Rule evaluator ───────────────────────────────────────────────────

export function evaluate(
  action: ActionEvent,
  rules: GuardianRule[] = DEFAULT_RULES,
): EvaluationResult {
  let worst: EvaluationResult | null = null;
  const severityOrder: Record<Severity, number> = {
    Low: 0,
    Medium: 1,
    High: 2,
    Critical: 3,
  };

  for (const rule of rules) {
    // Check if rule applies to this action type
    if (
      rule.actionTypes.length > 0 &&
      !rule.actionTypes.includes(action.actionType)
    ) {
      continue;
    }

    // Check if any pattern matches
    const searchText = [
      action.description,
      action.target ?? "",
      JSON.stringify(action.parameters),
    ]
      .join(" ")
      .toLowerCase();

    const matches = rule.patterns.some((p) =>
      searchText.includes(p.toLowerCase()),
    );

    if (!matches) continue;

    const result: EvaluationResult = {
      decision: rule.decision,
      severity: rule.severity,
      reason: rule.description,
      matchedRule: rule.name,
    };

    if (
      !worst ||
      severityOrder[result.severity] > severityOrder[worst.severity]
    ) {
      worst = result;
    }
  }

  return (
    worst ?? {
      decision: "Allow",
      severity: "Low",
      reason: "No rules matched",
    }
  );
}

// ── Guardian wrapper ─────────────────────────────────────────────────

/**
 * Wraps an async generator of AdapterEvents, intercepting tool_call events
 * and evaluating them through the guardian before yielding them downstream.
 *
 * - Allow: event passes through unchanged
 * - Flag: event passes through with guardianResult attached, notification emitted
 * - Block: event is replaced with an error event
 * - Escalate: event passes through with guardianResult, escalation event emitted
 */
export async function* withGuardian(
  runId: string,
  source: AsyncIterable<AdapterEvent>,
): AsyncGenerator<AdapterEvent> {
  for await (const event of source) {
    if (event.type !== "tool_call") {
      yield event;
      continue;
    }

    const action: ActionEvent = {
      runId,
      actionType: "tool_call",
      description: `${event.toolName}: ${JSON.stringify(event.toolInput ?? {})}`,
      target: event.toolName,
      parameters: event.toolInput ?? {},
    };

    const result = evaluate(action);

    // Emit guardian event for the frontend
    emitEvent("guardian:evaluation", {
      runId,
      action,
      result,
    });

    switch (result.decision) {
      case "Allow":
        yield event;
        break;

      case "Flag":
        emitEvent("guardian:flag", {
          runId,
          severity: result.severity,
          reason: result.reason,
          matchedRule: result.matchedRule,
        });
        yield { ...event, guardianResult: result };
        break;

      case "Block":
        emitEvent("guardian:block", {
          runId,
          severity: result.severity,
          reason: result.reason,
          matchedRule: result.matchedRule,
        });
        yield {
          type: "error",
          content: `Guardian blocked action: ${result.reason}`,
          guardianResult: result,
        };
        break;

      case "Escalate":
        emitEvent("guardian:escalate", {
          runId,
          severity: result.severity,
          reason: result.reason,
          matchedRule: result.matchedRule,
        });
        yield { ...event, guardianResult: result };
        break;
    }
  }
}
