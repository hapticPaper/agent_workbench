/**
 * Core data model types shared between frontend and sidecar.
 */

// ============================================================
// Workspace & Project
// ============================================================

export interface Workspace {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  settings: WorkspaceSettings;
}

export interface WorkspaceSettings {
  rootPath: string;
  defaultProviderId: string | null;
  defaultModelId: string | null;
  defaultIsolationLevel: IsolationLevel;
  guardianEnabled: boolean;
  mcpServers?: Record<string, McpServerConfig>;
}

// ============================================================
// MCP Server Configuration
// ============================================================

export interface McpServerConfig {
  command: string;
  args: string[];
  env?: Record<string, string>;
  enabled: boolean;
}

// ============================================================
// Skills & Playbooks
// ============================================================

export type SkillFormat = "claude-code" | "openclaw" | "charlie-labs" | "custom";

export interface ParsedSkill {
  id: string;
  name: string;
  description: string;
  rawContent: string;
  format: SkillFormat;
  metadata: Record<string, unknown>;
}

export interface ParsedPlaybook {
  id: string;
  name: string;
  description: string;
  rawContent: string;
  format: "charlie-labs" | "custom";
  sections: PlaybookSection[];
}

export interface PlaybookSection {
  heading: string;
  type:
    | "overview"
    | "prerequisites"
    | "steps"
    | "verify"
    | "rollback"
    | "custom";
  content: string;
}

// ============================================================
// Adapter Metadata (single source of truth — used by sidecar + frontend)
// ============================================================

/** Static metadata about an adapter, returned by listAdapters RPC. */
export interface AdapterInfo {
  /** Unique adapter identifier (e.g. "anthropic", "ollama"). */
  id: string;
  /** Human-readable name (e.g. "Anthropic", "Ollama (Local)"). */
  name: string;
  /** Whether this adapter requires an API key to run. */
  requiresApiKey: boolean;
  /** Default base URL for the provider's API. Omit if the adapter does not use HTTP (e.g. CLI subprocess adapters). */
  defaultBaseUrl?: string;
  /** True when the adapter's runtime executes tools itself (e.g. the claude
   * CLI's internal agent loop). The runner then skips its own MCP tool loop
   * and hands the adapter the enabled MCP server configs instead. */
  executesOwnTools?: boolean;
  /** Models known at registration time (may be empty if discovered dynamically). */
  models: AdapterModelInfo[];
}

export interface AdapterModelInfo {
  id: string;
  name: string;
  contextWindow: number;
  costPerInputToken: number;
  costPerOutputToken: number;
}

// ============================================================
// Agent Runs
// ============================================================

export type RunStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "aborted";

/** One message in a run's conversation history, persisted so completed
 * runs can be continued with follow-up prompts. */
export interface ConversationMessage {
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  /** For role=tool: the tool_call_id this result corresponds to. */
  toolCallId?: string;
  /** For role=assistant: tool calls the model made. */
  toolCalls?: { id: string; name: string; input: Record<string, unknown> }[];
}

export interface AgentRun {
  id: string;
  workspaceId: string;
  config: RunConfig;
  status: RunStatus;
  startedAt: string;
  completedAt: string | null;
  output: RunOutput;
  trace: TraceEvent[];
  metrics: RunMetrics;
  tags: string[];
  annotations: Annotation[];
  qualityRating: number | null;
  /** User-defined label for identifying this run in history. */
  label: string;
  /** Temp directory where input files were copied for this run. */
  runWorkspacePath?: string;
  /** Conversation history (absent on runs saved before continuation support). */
  messages?: ConversationMessage[];
  /** Provider session handle for adapters that run their own agent loop
   * (claude-cli): the CLI session id used with --resume on continuation. */
  sessionId?: string;
}

export interface RunInputFile {
  path: string;
  isDirectory: boolean;
}

export interface RunConfig {
  providerId: string;
  modelId: string;
  /** Provider API base URL override (empty string = use adapter default). */
  baseUrl: string;
  skillIds: string[];
  playbookId: string | null;
  prompt: string;
  systemPrompt: string;
  isolationLevel: IsolationLevel;
  secretIds: string[];
  temperature: number;
  maxTokens: number;
  /** Reasoning effort for providers that support it (claude-cli --effort).
   * Omitted = provider default. */
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  /** claude-cli only: enable Claude in Chrome (--chrome), which drives the
   * user's real Chrome via the browser extension. */
  chromeIntegration?: boolean;
  enabledServers: string[];
  maxToolTurns: number;
  inputFiles: RunInputFile[];
  /** If true, agent works on copies; user reviews diff and can merge back to originals. */
  inplace: boolean;
}

export interface RunOutput {
  raw: string;
  chunks: OutputChunk[];
}

export interface OutputChunk {
  content: string;
  timestamp: string;
}

export interface TraceEvent {
  id: string;
  timestamp: string;
  type:
    | "tool_call"
    | "tool_result"
    | "thinking"
    | "guardian_flag"
    | "error";
  name: string;
  input?: unknown;
  output?: unknown;
  durationMs: number;
  tokenCount?: { input: number; output: number };
}

export interface RunMetrics {
  totalTokensInput: number;
  totalTokensOutput: number;
  totalTokens: number;
  estimatedCostUsd: number;
  wallTimeMs: number;
  toolCallCount: number;
  guardianFlagCount: number;
}

export interface Annotation {
  id: string;
  runId: string;
  createdAt: string;
  text: string;
  anchor?: { startLine: number; endLine: number };
}

// ============================================================
// Comparison
// ============================================================

export interface ComparisonSession {
  id: string;
  name: string;
  workspaceId: string;
  createdAt: string;
  runIds: string[];
  notes: string;
}

// ============================================================
// Security & Sandbox
// ============================================================

export type IsolationLevel = "process" | "container" | "microvm" | "auto";

export interface SecretEntry {
  id: string;
  name: string;
  scope: SecretScope;
  createdAt: string;
  updatedAt: string;
  // Value is NEVER included — only retrieved through Rust vault commands
}

export interface SecretScope {
  workspaceId: string;
  projectId?: string;
}

export interface GuardianFlag {
  id: string;
  runId: string;
  timestamp: string;
  actionDescription: string;
  severity: "low" | "medium" | "high" | "critical";
  reason: string;
  decision: "allow" | "flag" | "block" | "escalate";
}
