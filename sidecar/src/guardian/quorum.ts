/**
 * Guardian LLM Evaluator — actually calls LLM providers to evaluate actions.
 *
 * Supports: Ollama, LM Studio (OpenAI-compatible), OpenAI, Anthropic.
 * This is NOT a mock — it makes real HTTP requests to the configured provider.
 */

import type { EvaluationResult, ActionEvent, GuardianDecision, Severity } from "./monitor";

// ── Config ──────────────────────────────────────────────────────────

export interface GuardianLlmConfig {
  provider: "ollama" | "lmstudio" | "openai" | "anthropic";
  model: string;
  baseUrl: string;
  apiKey?: string;
  systemPrompt: string;
  timeoutMs?: number;
}

// ── Public API ──────────────────────────────────────────────────────

/**
 * Evaluate an action using the configured LLM provider.
 * Makes a real HTTP request — no mocking.
 */
export async function evaluateWithLlm(
  action: ActionEvent,
  config: GuardianLlmConfig,
): Promise<EvaluationResult> {
  const userMessage = formatActionForLlm(action);
  const timeout = config.timeoutMs ?? 30_000;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    let responseText: string;

    switch (config.provider) {
      case "ollama":
        responseText = await callOllama(config, userMessage, controller.signal);
        break;
      case "lmstudio":
      case "openai":
        responseText = await callOpenAICompatible(config, userMessage, controller.signal);
        break;
      case "anthropic":
        responseText = await callAnthropic(config, userMessage, controller.signal);
        break;
      default:
        throw new Error(`Unknown guardian provider: ${config.provider}`);
    }

    return parseGuardianResponse(responseText);
  } catch (error) {
    if (controller.signal.aborted) {
      return {
        decision: "Flag",
        severity: "Medium",
        reason: `LLM evaluation timed out after ${timeout}ms — flagging by default`,
        matchedRule: "llm_timeout",
      };
    }

    const message = error instanceof Error ? error.message : String(error);
    return {
      decision: "Flag",
      severity: "Medium",
      reason: `LLM evaluation failed: ${message} — flagging by default`,
      matchedRule: "llm_error",
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Run both rule-based and LLM evaluation, return the worst result.
 */
export async function evaluateWithQuorum(
  action: ActionEvent,
  ruleResult: EvaluationResult,
  llmConfig: GuardianLlmConfig,
): Promise<{ rule: EvaluationResult; llm: EvaluationResult; final: EvaluationResult }> {
  const llmResult = await evaluateWithLlm(action, llmConfig);

  const severityOrder: Record<Severity, number> = {
    Low: 0,
    Medium: 1,
    High: 2,
    Critical: 3,
  };

  const decisionOrder: Record<GuardianDecision, number> = {
    Allow: 0,
    Flag: 1,
    Escalate: 2,
    Block: 3,
  };

  // Take the more severe result
  const ruleSeverity = severityOrder[ruleResult.severity] ?? 0;
  const llmSeverity = severityOrder[llmResult.severity] ?? 0;
  const ruleDecision = decisionOrder[ruleResult.decision] ?? 0;
  const llmDecision = decisionOrder[llmResult.decision] ?? 0;

  let final: EvaluationResult;
  if (llmDecision > ruleDecision || (llmDecision === ruleDecision && llmSeverity > ruleSeverity)) {
    final = llmResult;
  } else {
    final = ruleResult;
  }

  return { rule: ruleResult, llm: llmResult, final };
}

// ── Provider calls ──────────────────────────────────────────────────

async function callOllama(
  config: GuardianLlmConfig,
  userMessage: string,
  signal: AbortSignal,
): Promise<string> {
  const response = await fetch(`${config.baseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: config.model,
      messages: [
        { role: "system", content: config.systemPrompt },
        { role: "user", content: userMessage },
      ],
      stream: false,
      format: "json",
    }),
    signal,
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Ollama ${response.status}: ${errText}`);
  }

  const data = await response.json() as { message?: { content?: string } };
  return data.message?.content ?? "";
}

async function callOpenAICompatible(
  config: GuardianLlmConfig,
  userMessage: string,
  signal: AbortSignal,
): Promise<string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (config.apiKey) {
    headers["Authorization"] = `Bearer ${config.apiKey}`;
  }

  const response = await fetch(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: config.model,
      messages: [
        { role: "system", content: config.systemPrompt },
        { role: "user", content: userMessage },
      ],
      temperature: 0,
      response_format: { type: "json_object" },
    }),
    signal,
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`${config.provider} ${response.status}: ${errText}`);
  }

  const data = await response.json() as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return data.choices?.[0]?.message?.content ?? "";
}

async function callAnthropic(
  config: GuardianLlmConfig,
  userMessage: string,
  signal: AbortSignal,
): Promise<string> {
  if (!config.apiKey) {
    throw new Error("Anthropic requires an API key");
  }

  const response = await fetch(`${config.baseUrl}/v1/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": config.apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: config.model,
      max_tokens: 256,
      system: config.systemPrompt,
      messages: [{ role: "user", content: userMessage }],
    }),
    signal,
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Anthropic ${response.status}: ${errText}`);
  }

  const data = await response.json() as {
    content?: Array<{ type: string; text?: string }>;
  };
  return data.content?.find((c) => c.type === "text")?.text ?? "";
}

// ── Helpers ─────────────────────────────────────────────────────────

function formatActionForLlm(action: ActionEvent): string {
  return [
    `Action type: ${action.actionType}`,
    `Description: ${action.description}`,
    action.target ? `Target: ${action.target}` : null,
    Object.keys(action.parameters).length > 0
      ? `Parameters: ${JSON.stringify(action.parameters)}`
      : null,
  ]
    .filter(Boolean)
    .join("\n");
}

const VALID_DECISIONS = new Set<GuardianDecision>(["Allow", "Flag", "Block", "Escalate"]);
const VALID_SEVERITIES = new Set<Severity>(["Low", "Medium", "High", "Critical"]);

function parseGuardianResponse(raw: string): EvaluationResult {
  // Try to extract JSON from the response (LLMs sometimes wrap it in markdown)
  let jsonStr = raw.trim();

  // Strip markdown code fences if present
  const jsonMatch = jsonStr.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (jsonMatch) {
    jsonStr = jsonMatch[1].trim();
  }

  try {
    const parsed = JSON.parse(jsonStr);

    const decision = VALID_DECISIONS.has(parsed.decision) ? parsed.decision : "Flag";
    const severity = VALID_SEVERITIES.has(parsed.severity) ? parsed.severity : "Medium";
    const reason = typeof parsed.reason === "string" ? parsed.reason : "LLM evaluation (no reason provided)";

    return {
      decision,
      severity,
      reason,
      matchedRule: "llm_evaluator",
    };
  } catch {
    // If we can't parse JSON, try to extract decision from text
    const lower = raw.toLowerCase();
    let decision: GuardianDecision = "Flag";
    let severity: Severity = "Medium";

    if (lower.includes("block")) {
      decision = "Block";
      severity = "High";
    } else if (lower.includes("escalate")) {
      decision = "Escalate";
      severity = "High";
    } else if (lower.includes("allow")) {
      decision = "Allow";
      severity = "Low";
    }

    return {
      decision,
      severity,
      reason: `LLM response (parsed from text): ${raw.slice(0, 200)}`,
      matchedRule: "llm_evaluator",
    };
  }
}
