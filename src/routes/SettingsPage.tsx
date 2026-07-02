import { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { sidecarCall } from "@/lib/sidecar";
import { useAppStore } from "@/stores/useAppStore";
import { useVaultSecrets } from "@/hooks/useVaultSecrets";
import type { Workspace, AdapterInfo, McpServerConfig } from "../../shared/types/models";
import {
  Lock,
  Unlock,
  Plus,
  Trash2,
  Fingerprint,
  Eye,
  EyeOff,
  Shield,
  ShieldAlert,
  ShieldX,
  ArrowUpCircle,
  ChevronDown,
  ChevronRight,
  Bot,
  FolderOpen,
  Pencil,
  Check,
  X,
  Loader2,
  Server,
  Plug,
  Sun,
  Moon,
  Monitor,
  Palette,
} from "lucide-react";
import { pickFolder } from "../lib/dialogs";
import { BUILTIN_THEMES } from "../lib/theme/registry";
import type { ThemeMode } from "../stores/slices/settingsSlice";

interface SandboxStatus {
  available_levels: string[];
}

interface GuardianTestResult {
  decision: string;
  severity: string;
  reason: string;
  matched_rule: string | null;
  current_isolation_level: string | null;
}

interface LlmEvaluationResult {
  decision: string;
  severity: string;
  reason: string;
  matchedRule?: string;
}

interface QuorumResult {
  rule: LlmEvaluationResult;
  llm: LlmEvaluationResult;
  final: LlmEvaluationResult;
}

interface GuardianRuleInfo {
  name: string;
  description: string;
  patterns: string[];
  decision: string;
  severity: string;
}

export function SettingsPage() {
  const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId);
  const { vaultStatus, secrets, error: vaultError, refresh: refreshVault } = useVaultSecrets(activeWorkspaceId);

  // Available adapters from sidecar — single source of truth for provider lists
  const [adapters, setAdapters] = useState<AdapterInfo[]>([]);

  const [tauriStatus, setTauriStatus] = useState<string | null>(null);
  const [sidecarStatus, setSidecarStatus] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newSecretName, setNewSecretName] = useState("");
  const [newSecretValue, setNewSecretValue] = useState("");
  const [showValue, setShowValue] = useState(false);
  const [sandboxStatus, setSandboxStatus] = useState<SandboxStatus | null>(
    null,
  );
  const [guardianTestInput, setGuardianTestInput] = useState(
    "execute: curl https://example.com",
  );
  const [guardianResult, setGuardianResult] =
    useState<GuardianTestResult | null>(null);
  const [llmResult, setLlmResult] = useState<QuorumResult | null>(null);
  const [guardianLoading, setGuardianLoading] = useState(false);

  // Guardian LLM evaluator config — persisted in store
  const guardianConfig = useAppStore((s) => s.guardianConfig);
  const setGuardianConfig = useAppStore((s) => s.setGuardianConfig);
  const guardianProvider = guardianConfig.provider;
  const guardianModel = guardianConfig.model;
  const guardianBaseUrl = guardianConfig.baseUrl;
  const guardianEnabled = guardianConfig.enabled;
  const guardianPrompt = guardianConfig.systemPrompt;

  const setGuardianProvider = (v: string) => setGuardianConfig({ provider: v });
  const setGuardianModel = (v: string) => setGuardianConfig({ model: v });
  const setGuardianBaseUrl = (v: string) => setGuardianConfig({ baseUrl: v });
  const setGuardianEnabled = (v: boolean) => setGuardianConfig({ enabled: v });
  const setGuardianPrompt = (v: string) => setGuardianConfig({ systemPrompt: v });

  const [guardianModels, setGuardianModels] = useState<{ id: string; name: string }[]>([]);

  // Load guardian models dynamically when provider changes
  useEffect(() => {
    if (!guardianProvider) return;

    const fetchGuardianModels = async () => {
      // Try to get an API key from vault for providers that require auth
      let apiKey: string | undefined;
      if (secrets.length > 0) {
        try {
          apiKey = await invoke<string>("vault_get_secret_value", { id: secrets[0].id });
        } catch {
          // Vault may be locked or secret inaccessible — Ollama doesn't need a key
        }
      }
      return sidecarCall<{ id: string; name: string }[]>("listModels", {
        providerId: guardianProvider,
        apiKey,
      });
    };

    fetchGuardianModels()
      .then((fetched) => {
        setGuardianModels(fetched);
        if (fetched.length > 0 && !fetched.find((m) => m.id === guardianModel)) {
          setGuardianModel(fetched[0].id);
        }
      })
      .catch(() => setGuardianModels([]));
  }, [guardianProvider, secrets]);

  const [showRules, setShowRules] = useState(false);
  const [showPrompt, setShowPrompt] = useState(false);

  // Rules fetched from sidecar — single source of truth
  const [guardianRules, setGuardianRules] = useState<GuardianRuleInfo[]>([]);

  // Workspace management
  const workspaces = useAppStore((s) => s.workspaces);
  const setActiveWorkspace = useAppStore((s) => s.setActiveWorkspace);
  const addWorkspace = useAppStore((s) => s.addWorkspace);
  const removeWorkspace = useAppStore((s) => s.removeWorkspace);
  const setWorkspaces = useAppStore((s) => s.setWorkspaces);
  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId);

  const [editingField, setEditingField] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [wsNewName, setWsNewName] = useState("");
  const [wsNewPath, setWsNewPath] = useState("");
  const [showNewWsForm, setShowNewWsForm] = useState(false);

  // MCP Servers
  const [showMcp, setShowMcp] = useState(false);
  const [mcpServers, setMcpServers] = useState<Record<string, McpServerConfig>>({});
  const [mcpConnected, setMcpConnected] = useState<Set<string>>(new Set());
  const [newServerName, setNewServerName] = useState("");
  const [newServerCommand, setNewServerCommand] = useState("npx");
  const [newServerArgs, setNewServerArgs] = useState("");
  const [mcpConnecting, setMcpConnecting] = useState<string | null>(null);

  const startEdit = (field: string, currentValue: string) => {
    setEditingField(field);
    setEditValue(currentValue);
  };

  const cancelEdit = () => {
    setEditingField(null);
    setEditValue("");
  };

  const saveWorkspaceField = async (field: string, value: string) => {
    if (!activeWorkspace) return;
    try {
      const updates: Record<string, unknown> = {};
      if (field === "name") {
        updates.name = value;
      } else if (field === "description") {
        updates.description = value;
      } else if (field === "rootPath") {
        updates.settings = { ...activeWorkspace.settings, rootPath: value };
      } else if (field === "defaultProviderId") {
        updates.settings = { ...activeWorkspace.settings, defaultProviderId: value || null };
      } else if (field === "defaultModelId") {
        updates.settings = { ...activeWorkspace.settings, defaultModelId: value || null };
      } else if (field === "defaultIsolationLevel") {
        updates.settings = { ...activeWorkspace.settings, defaultIsolationLevel: value };
      } else if (field === "guardianEnabled") {
        updates.settings = { ...activeWorkspace.settings, guardianEnabled: value === "true" };
      }
      const updated = await sidecarCall<Workspace>("updateWorkspace", {
        workspaceId: activeWorkspace.id,
        ...updates,
      });
      setWorkspaces(workspaces.map((w) => (w.id === updated.id ? updated : w)));
      cancelEdit();
    } catch (err) {
      setError(`Failed to update workspace: ${err}`);
    }
  };

  const handleCreateWorkspace = async () => {
    const name = wsNewName.trim();
    if (!name) return;
    try {
      const ws = await sidecarCall<Workspace>("createWorkspace", {
        name,
        rootPath: wsNewPath.trim(),
      });
      addWorkspace(ws);
      setActiveWorkspace(ws.id);
      setWsNewName("");
      setWsNewPath("");
      setShowNewWsForm(false);
    } catch (err) {
      setError(`Failed to create workspace: ${err}`);
    }
  };

  const handleDeleteWorkspace = async (id: string) => {
    try {
      await sidecarCall("deleteWorkspace", { workspaceId: id });
      removeWorkspace(id);
    } catch (err) {
      setError(`Failed to delete workspace: ${err}`);
    }
  };

  useEffect(() => {
    invoke<string>("greet", { name: "Developer" })
      .then((msg) => setTauriStatus(msg))
      .catch((err) => setTauriStatus(`Error: ${err}`));

    sidecarCall<{ pong: boolean; timestamp: string; version: string }>("ping")
      .then((result) =>
        setSidecarStatus(`v${result.version} — ${result.timestamp}`),
      )
      .catch((err) => setSidecarStatus(`Error: ${err}`));

    invoke<SandboxStatus>("sandbox_status")
      .then(setSandboxStatus)
      .catch((err) => setError(`Sandbox status failed: ${err}`));

    sidecarCall<GuardianRuleInfo[]>("guardianListRules")
      .then(setGuardianRules)
      .catch((err) => setError(`Failed to load guardian rules: ${err}`));

    sidecarCall<AdapterInfo[]>("listAdapters")
      .then(setAdapters)
      .catch((err) => setError(`Failed to list adapters: ${err}`));
  }, []);

  // Load MCP server config from workspace
  useEffect(() => {
    if (!activeWorkspace?.settings.mcpServers) return;
    setMcpServers(activeWorkspace.settings.mcpServers);
  }, [activeWorkspace?.settings.mcpServers]);

  // Load connected MCP servers
  useEffect(() => {
    sidecarCall<string[]>("mcpListConnected")
      .then((ids) => setMcpConnected(new Set(ids)))
      .catch(() => {});
  }, []);

  const addMcpServer = async () => {
    if (!newServerName.trim() || !newServerCommand.trim()) return;
    const config: McpServerConfig = {
      command: newServerCommand.trim(),
      args: newServerArgs.trim().split(/\s+/).filter(Boolean),
      enabled: true,
    };
    const updated = { ...mcpServers, [newServerName.trim()]: config };
    setMcpServers(updated);
    setNewServerName("");
    setNewServerArgs("");
    // Persist to workspace settings
    if (activeWorkspaceId) {
      sidecarCall("updateWorkspace", {
        workspaceId: activeWorkspaceId,
        settings: { ...activeWorkspace?.settings, mcpServers: updated },
      }).catch(console.error);
    }
  };

  const removeMcpServer = async (id: string) => {
    // Disconnect first if connected
    if (mcpConnected.has(id)) {
      await sidecarCall("mcpDisconnect", { serverId: id }).catch(() => {});
      setMcpConnected((prev) => { const next = new Set(prev); next.delete(id); return next; });
    }
    const updated = { ...mcpServers };
    delete updated[id];
    setMcpServers(updated);
    if (activeWorkspaceId) {
      sidecarCall("updateWorkspace", {
        workspaceId: activeWorkspaceId,
        settings: { ...activeWorkspace?.settings, mcpServers: updated },
      }).catch(console.error);
    }
  };

  const toggleMcpServer = async (id: string) => {
    const config = mcpServers[id];
    if (!config) return;

    setMcpConnecting(id);
    try {
      if (mcpConnected.has(id)) {
        await sidecarCall("mcpDisconnect", { serverId: id });
        setMcpConnected((prev) => { const next = new Set(prev); next.delete(id); return next; });
      } else {
        await sidecarCall("mcpConnect", { serverId: id, config });
        setMcpConnected((prev) => new Set(prev).add(id));
      }
    } catch (err) {
      console.error("MCP toggle error:", err);
    } finally {
      setMcpConnecting(null);
    }
  };

  const handleCreate = async () => {
    setError(null);
    if (!password) {
      setError("Password is required");
      return;
    }
    try {
      await invoke("vault_create", { password });
      setPassword("");
      await refreshVault();
    } catch (err) {
      setError(String(err));
    }
  };

  const handleUnlock = async () => {
    setError(null);
    if (!password) {
      setError("Password is required");
      return;
    }
    try {
      await invoke("vault_unlock", { password });
      setPassword("");
      await refreshVault();
    } catch (err) {
      setError(String(err));
    }
  };

  const handleBiometricUnlock = async () => {
    setError(null);
    try {
      const result = await invoke<boolean>("biometric_unlock");
      if (result) {
        await refreshVault();
      } else {
        setError("Touch ID not set up yet — unlock with your password first");
      }
    } catch (err) {
      setError(String(err));
    }
  };

  const handleLock = async () => {
    setError(null);
    try {
      await invoke("vault_lock");
      await refreshVault();
    } catch (err) {
      setError(String(err));
    }
  };

  const handleAddSecret = async () => {
    setError(null);
    if (!newSecretName || !newSecretValue) {
      setError("Name and value are required");
      return;
    }
    try {
      await invoke("vault_store_secret", {
        request: {
          name: newSecretName,
          value: newSecretValue,
          workspace_id: activeWorkspaceId ?? "global",
          project_id: null,
        },
      });
      setNewSecretName("");
      setNewSecretValue("");
      setShowAddForm(false);
      setShowValue(false);
      await refreshVault();
    } catch (err) {
      setError(String(err));
    }
  };

  const handleGuardianTest = async () => {
    setError(null);
    setGuardianResult(null);
    setLlmResult(null);
    setGuardianLoading(true);

    const action = {
      runId: "test-run",
      actionType: "tool_call",
      description: guardianTestInput,
      target: null,
      parameters: {},
    };

    try {
      if (guardianEnabled) {
        // Call the sidecar quorum evaluator — runs BOTH rule-based and LLM
        const result = await sidecarCall<QuorumResult>("guardianEvaluateQuorum", {
          action,
          config: {
            provider: guardianProvider,
            model: guardianModel,
            baseUrl: guardianBaseUrl,
            systemPrompt: guardianPrompt,
            timeoutMs: 30_000,
          },
        });
        setLlmResult(result);
        // Also show the final decision in the simple result view
        setGuardianResult({
          decision: result.final.decision,
          severity: result.final.severity,
          reason: result.final.reason,
          matched_rule: result.final.matchedRule ?? null,
          current_isolation_level: null,
        });
      } else {
        // LLM disabled — only run rule-based evaluation via sidecar
        const result = await sidecarCall<LlmEvaluationResult>("guardianEvaluateRules", action);
        setGuardianResult({
          decision: result.decision,
          severity: result.severity,
          reason: result.reason,
          matched_rule: result.matchedRule ?? null,
          current_isolation_level: null,
        });
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setGuardianLoading(false);
    }
  };

  const handleDeleteSecret = async (id: string) => {
    setError(null);
    try {
      await invoke("vault_delete_secret", { id });
      await refreshVault();
    } catch (err) {
      setError(String(err));
    }
  };

  return (
    <div className="absolute inset-0 overflow-auto p-6">
      <div className="max-w-2xl">
      <h2 className="mb-6 text-lg font-semibold">Settings</h2>

      {/* Appearance */}
      <AppearanceSection />

      {/* System Status */}
      <section className="mb-8">
        <h3 className="mb-3 text-sm font-medium text-[var(--ui-fg-secondary)]">
          System Status
        </h3>
        <div className="space-y-2 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-elev)] p-4">
          <StatusRow label="Tauri IPC" value={tauriStatus} />
          <StatusRow label="Sidecar" value={sidecarStatus} />
          <StatusRow
            label="Vault"
            value={
              vaultStatus === null
                ? null
                : !vaultStatus.exists
                  ? "Not created"
                  : vaultStatus.unlocked
                    ? "Unlocked"
                    : "Locked"
            }
          />
          <StatusRow
            label="Sandbox"
            value={
              sandboxStatus === null
                ? null
                : `${sandboxStatus.available_levels.length} backend${sandboxStatus.available_levels.length !== 1 ? "s" : ""}`
            }
          />
          <StatusRow label="Guardian" value="Active" />
        </div>
      </section>

      {/* Workspace Management */}
      <section className="mb-8">
        <h3 className="mb-3 text-sm font-medium text-[var(--ui-fg-secondary)]">
          Workspaces
        </h3>
        <div className="space-y-3 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-elev)] p-4">
          {/* Workspace list */}
          {workspaces.length > 0 ? (
            <div className="space-y-1">
              {workspaces.map((ws) => (
                <div
                  key={ws.id}
                  onClick={() => setActiveWorkspace(ws.id)}
                  className={`group flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 transition-colors ${
                    ws.id === activeWorkspaceId
                      ? "bg-[var(--ui-list-selected)] text-[var(--ui-list-selected-fg)] border border-transparent"
                      : "border border-transparent hover:bg-[var(--ui-list-hover)]"
                  }`}
                >
                  <FolderOpen
                    size={16}
                    className={
                      ws.id === activeWorkspaceId
                        ? "text-[var(--ui-accent)]"
                        : "text-[var(--ui-fg-muted)]"
                    }
                  />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{ws.name}</div>
                    {ws.settings.rootPath && (
                      <div className="text-xs text-[var(--ui-fg-muted)] truncate">
                        {ws.settings.rootPath}
                      </div>
                    )}
                  </div>
                  {ws.id === activeWorkspaceId && (
                    <span className="text-[10px] font-medium uppercase text-[var(--ui-accent)]">
                      Active
                    </span>
                  )}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteWorkspace(ws.id);
                    }}
                    className="opacity-0 group-hover:opacity-100 text-[var(--ui-fg-muted)] hover:text-[var(--ui-error)] p-1"
                    title="Delete workspace"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-[var(--ui-fg-muted)]">
              No workspaces yet. Click &ldquo;New Workspace&rdquo; below to create one.
            </p>
          )}

          {/* New workspace form */}
          {showNewWsForm ? (
            <div className="space-y-2 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] p-3">
              <input
                type="text"
                placeholder="Workspace name"
                value={wsNewName}
                onChange={(e) => setWsNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleCreateWorkspace();
                  if (e.key === "Escape") setShowNewWsForm(false);
                }}
                autoFocus
                className="w-full rounded border border-[var(--ui-border)] bg-[var(--ui-bg-elev)] px-3 py-1.5 text-sm outline-none focus:border-[var(--ui-accent)]"
              />
              <div className="flex gap-2">
                <div className="flex min-w-0 flex-1 items-center rounded border border-[var(--ui-border)] bg-[var(--ui-bg-elev)] px-3 py-1.5">
                  <span className={`truncate text-sm ${wsNewPath ? "text-[var(--ui-fg)]" : "text-[var(--ui-fg-muted)]"}`}>
                    {wsNewPath || "No folder selected (optional)"}
                  </span>
                </div>
                <button
                  onClick={async () => {
                    const selected = await pickFolder("Choose project folder");
                    if (selected) setWsNewPath(selected);
                  }}
                  className="flex shrink-0 items-center gap-1.5 rounded border border-[var(--ui-border)] bg-[var(--ui-bg-elev)] px-3 py-1.5 text-sm text-[var(--ui-fg-muted)] transition-colors hover:border-[var(--ui-accent)] hover:text-[var(--ui-fg)]"
                >
                  <FolderOpen size={14} />
                  Browse
                </button>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  onClick={() => {
                    setShowNewWsForm(false);
                    setWsNewName("");
                    setWsNewPath("");
                  }}
                  className="rounded px-3 py-1.5 text-sm text-[var(--ui-fg-muted)] hover:text-[var(--ui-fg)]"
                >
                  Cancel
                </button>
                <button
                  onClick={handleCreateWorkspace}
                  disabled={!wsNewName.trim()}
                  className="rounded bg-[var(--ui-accent)] px-4 py-1.5 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
                >
                  Create
                </button>
              </div>
            </div>
          ) : (
            <button
              onClick={() => setShowNewWsForm(true)}
              className="flex items-center gap-2 text-sm text-[var(--ui-fg-muted)] hover:text-[var(--ui-fg)]"
            >
              <Plus className="h-4 w-4" />
              New Workspace
            </button>
          )}

          {/* Active workspace settings */}
          {activeWorkspace && (
            <div className="mt-4 space-y-3 border-t border-[var(--ui-border)] pt-4">
              <h4 className="text-xs font-medium uppercase tracking-wide text-[var(--ui-fg-muted)]">
                Active Workspace Settings
              </h4>

              {/* Name */}
              <SettingsField
                label="Name"
                value={activeWorkspace.name}
                editing={editingField === "name"}
                editValue={editValue}
                onEdit={() => startEdit("name", activeWorkspace.name)}
                onCancel={cancelEdit}
                onChange={setEditValue}
                onSave={() => saveWorkspaceField("name", editValue)}
              />

              {/* Description */}
              <SettingsField
                label="Description"
                value={activeWorkspace.description || "(none)"}
                editing={editingField === "description"}
                editValue={editValue}
                onEdit={() =>
                  startEdit("description", activeWorkspace.description)
                }
                onCancel={cancelEdit}
                onChange={setEditValue}
                onSave={() => saveWorkspaceField("description", editValue)}
              />

              {/* Root Path — folder picker */}
              <div className="flex items-center gap-3">
                <span className="min-w-[100px] text-xs text-[var(--ui-fg-muted)]">
                  Root Path
                </span>
                <div className="group flex min-w-0 flex-1 items-center gap-2">
                  <span className={`truncate text-sm ${activeWorkspace.settings.rootPath ? "" : "text-[var(--ui-fg-muted)]"}`}>
                    {activeWorkspace.settings.rootPath || "(not set)"}
                  </span>
                  <button
                    onClick={async () => {
                      const selected = await pickFolder("Choose project folder");
                      if (selected) saveWorkspaceField("rootPath", selected);
                    }}
                    className="shrink-0 rounded border border-[var(--ui-border)] px-2 py-0.5 text-xs text-[var(--ui-fg-muted)] transition-colors hover:border-[var(--ui-accent)] hover:text-[var(--ui-fg)]"
                  >
                    <FolderOpen size={12} className="inline mr-1" />
                    Browse
                  </button>
                </div>
              </div>

              {/* Default Provider */}
              <div className="flex items-center gap-3">
                <span className="min-w-[100px] text-xs text-[var(--ui-fg-muted)]">
                  Default Provider
                </span>
                <select
                  value={activeWorkspace.settings.defaultProviderId ?? ""}
                  onChange={(e) => saveWorkspaceField("defaultProviderId", e.target.value)}
                  className="flex-1 rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2 py-1 text-sm outline-none focus:border-[var(--ui-accent)]"
                >
                  <option value="">None (select at run time)</option>
                  {adapters.map((a) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
              </div>

              {/* Default Model */}
              <SettingsField
                label="Default Model"
                value={activeWorkspace.settings.defaultModelId || "(none)"}
                editing={editingField === "defaultModelId"}
                editValue={editValue}
                onEdit={() =>
                  startEdit("defaultModelId", activeWorkspace.settings.defaultModelId ?? "")
                }
                onCancel={cancelEdit}
                onChange={setEditValue}
                onSave={() => saveWorkspaceField("defaultModelId", editValue)}
                placeholder="e.g. claude-sonnet-4-20250514"
              />

              {/* Default Isolation */}
              <div className="flex items-center gap-3">
                <span className="min-w-[100px] text-xs text-[var(--ui-fg-muted)]">
                  Isolation Level
                </span>
                <select
                  value={activeWorkspace.settings.defaultIsolationLevel}
                  onChange={(e) => saveWorkspaceField("defaultIsolationLevel", e.target.value)}
                  className="flex-1 rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2 py-1 text-sm outline-none focus:border-[var(--ui-accent)]"
                >
                  <option value="process">Process</option>
                  <option value="container">Container</option>
                  <option value="auto">Auto</option>
                </select>
              </div>

              {/* Guardian Enabled */}
              <div className="flex items-center gap-3">
                <span className="min-w-[100px] text-xs text-[var(--ui-fg-muted)]">
                  Guardian
                </span>
                <button
                  onClick={() =>
                    saveWorkspaceField(
                      "guardianEnabled",
                      activeWorkspace.settings.guardianEnabled ? "false" : "true",
                    )
                  }
                  className={`relative h-5 w-9 rounded-full transition-colors ${
                    activeWorkspace.settings.guardianEnabled
                      ? "bg-[var(--ui-accent)]"
                      : "bg-[var(--ui-border)]"
                  }`}
                >
                  <span
                    className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                      activeWorkspace.settings.guardianEnabled ? "left-[18px]" : "left-0.5"
                    }`}
                  />
                </button>
                <span className="text-xs text-[var(--ui-fg-muted)]">
                  {activeWorkspace.settings.guardianEnabled ? "Enabled" : "Disabled"}
                </span>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Vault Management */}
      <section className="mb-8">
        <h3 className="mb-3 text-sm font-medium text-[var(--ui-fg-secondary)]">
          Vault
        </h3>
        <div className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-elev)] p-4">
          {(error || vaultError) && (
            <div className="mb-4 rounded bg-[var(--ui-error)]/10 px-3 py-2 text-sm text-[var(--ui-error)]">
              {error || vaultError}
            </div>
          )}

          {vaultStatus && !vaultStatus.exists && (
            <div className="space-y-3">
              <p className="text-sm text-[var(--ui-fg-muted)]">
                No vault found. Create one to securely store API keys and secrets for your agent runs.
              </p>
              <div className="flex gap-2">
                <input
                  type="password"
                  placeholder="Master password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleCreate()}
                  className="flex-1 rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-1.5 text-sm outline-none focus:border-[var(--ui-accent)]"
                />
                <button
                  onClick={handleCreate}
                  className="rounded bg-[var(--ui-accent)] px-4 py-1.5 text-sm font-medium text-white hover:opacity-90"
                >
                  Create Vault
                </button>
              </div>
            </div>
          )}

          {vaultStatus && vaultStatus.exists && !vaultStatus.unlocked && (
            <div className="space-y-3">
              <p className="text-sm text-[var(--ui-fg-muted)]">
                Vault is locked. Enter your password to unlock.
              </p>
              <div className="flex gap-2">
                <input
                  type="password"
                  placeholder="Master password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleUnlock()}
                  className="flex-1 rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-1.5 text-sm outline-none focus:border-[var(--ui-accent)]"
                />
                <button
                  onClick={handleUnlock}
                  className="rounded bg-[var(--ui-accent)] px-4 py-1.5 text-sm font-medium text-white hover:opacity-90"
                >
                  <Unlock className="inline-block h-4 w-4" />
                </button>
                {vaultStatus.biometric_available && (
                  <button
                    onClick={handleBiometricUnlock}
                    className="rounded border border-[var(--ui-border)] px-4 py-1.5 text-sm hover:bg-[var(--ui-bg)]"
                    title="Unlock with Touch ID"
                  >
                    <Fingerprint className="inline-block h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          )}

          {vaultStatus && vaultStatus.unlocked && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-sm text-[var(--ui-fg-muted)]">
                  {secrets.length} secret{secrets.length !== 1 ? "s" : ""}{" "}
                  stored
                </span>
                <div className="flex gap-2">
                  <button
                    onClick={() => setShowAddForm(!showAddForm)}
                    className="flex items-center gap-1.5 rounded border border-[var(--ui-border)] px-3 py-1.5 text-sm hover:bg-[var(--ui-bg)]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Secret
                  </button>
                  <button
                    onClick={handleLock}
                    className="flex items-center gap-1.5 rounded border border-[var(--ui-border)] px-3 py-1.5 text-sm hover:bg-[var(--ui-bg)]"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    Lock
                  </button>
                </div>
              </div>

              {showAddForm && (
                <div className="space-y-2 rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] p-3">
                  <input
                    type="text"
                    placeholder="Secret name (e.g. ANTHROPIC_API_KEY)"
                    value={newSecretName}
                    onChange={(e) => setNewSecretName(e.target.value)}
                    className="w-full rounded border border-[var(--ui-border)] bg-[var(--ui-bg-elev)] px-3 py-1.5 text-sm outline-none focus:border-[var(--ui-accent)]"
                  />
                  <div className="relative">
                    <input
                      type={showValue ? "text" : "password"}
                      placeholder="Secret value"
                      value={newSecretValue}
                      onChange={(e) => setNewSecretValue(e.target.value)}
                      className="w-full rounded border border-[var(--ui-border)] bg-[var(--ui-bg-elev)] px-3 py-1.5 pr-10 text-sm outline-none focus:border-[var(--ui-accent)]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowValue(!showValue)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ui-fg-muted)] hover:text-[var(--ui-fg)]"
                    >
                      {showValue ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      onClick={() => {
                        setShowAddForm(false);
                        setNewSecretName("");
                        setNewSecretValue("");
                        setShowValue(false);
                      }}
                      className="rounded px-3 py-1.5 text-sm text-[var(--ui-fg-muted)] hover:text-[var(--ui-fg)]"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={handleAddSecret}
                      className="rounded bg-[var(--ui-accent)] px-4 py-1.5 text-sm font-medium text-white hover:opacity-90"
                    >
                      Save
                    </button>
                  </div>
                </div>
              )}

              {secrets.length > 0 && (
                <div className="space-y-1">
                  {secrets.map((secret) => (
                    <div
                      key={secret.id}
                      className="flex items-center justify-between rounded px-3 py-2 hover:bg-[var(--ui-bg)]"
                    >
                      <div>
                        <span className="text-sm font-medium">
                          {secret.name}
                        </span>
                        <span className="ml-2 text-xs text-[var(--ui-fg-muted)]">
                          {secret.created_at ? new Date(secret.created_at).toLocaleDateString() : ""}
                        </span>
                      </div>
                      <button
                        onClick={() => handleDeleteSecret(secret.id)}
                        className="rounded p-1 text-[var(--ui-fg-muted)] hover:bg-[var(--ui-error)]/10 hover:text-[var(--ui-error)]"
                        title="Delete secret"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Sandbox */}
      <section className="mb-8">
        <h3 className="mb-3 text-sm font-medium text-[var(--ui-fg-secondary)]">
          Sandbox
        </h3>
        <div className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-elev)] p-4">
          <span className="text-xs font-medium text-[var(--ui-fg-muted)]">
            Isolation Backends
          </span>
          <div className="mt-2 flex gap-2">
            {sandboxStatus?.available_levels.map((level) => (
              <span
                key={level}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--ui-border)] px-3 py-1 text-xs"
              >
                <Shield className="h-3 w-3 text-[var(--ui-success)]" />
                {level}
              </span>
            )) ?? (
              <span className="text-xs text-[var(--ui-fg-muted)]">
                Loading...
              </span>
            )}
          </div>
        </div>
      </section>

      {/* ── MCP Servers ─────────────────────────────────── */}
      <div className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)]">
        <button
          className="flex w-full items-center gap-3 p-4"
          onClick={() => setShowMcp(!showMcp)}
        >
          {showMcp ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          <Server className="h-4 w-4 text-[var(--ui-accent)]" />
          <span className="text-sm font-medium text-[var(--ui-fg)]">
            MCP Servers
          </span>
          <span className="ml-auto text-xs text-[var(--ui-fg-muted)]">
            {mcpConnected.size}/{Object.keys(mcpServers).length} connected
          </span>
        </button>

        {showMcp && (
          <div className="border-t border-[var(--ui-border)] p-4 space-y-4">
            <p className="text-xs text-[var(--ui-fg-muted)]">
              MCP servers provide tools (file access, web fetch, shell, git) for agent runs.
              Add servers and connect them to make their tools available.
            </p>

            {/* Existing servers */}
            {Object.entries(mcpServers).length > 0 && (
              <div className="space-y-2">
                {Object.entries(mcpServers).map(([id, config]) => {
                  const connected = mcpConnected.has(id);
                  const connecting = mcpConnecting === id;
                  return (
                    <div
                      key={id}
                      className="flex items-center gap-3 rounded border border-[var(--ui-border)] bg-[var(--ui-bg-elev)] px-3 py-2"
                    >
                      <Plug className={`h-3.5 w-3.5 ${connected ? "text-green-400" : "text-[var(--ui-fg-muted)]"}`} />
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium text-[var(--ui-fg)]">{id}</div>
                        <div className="truncate text-[10px] font-mono text-[var(--ui-fg-muted)]">
                          {config.command} {config.args.join(" ")}
                        </div>
                      </div>
                      <button
                        onClick={() => toggleMcpServer(id)}
                        disabled={connecting}
                        className={`rounded px-2.5 py-1 text-xs font-medium ${
                          connected
                            ? "bg-green-500/10 text-green-400 hover:bg-red-500/10 hover:text-red-400"
                            : "bg-[var(--ui-accent)]/10 text-[var(--ui-accent)] hover:bg-[var(--ui-accent)]/20"
                        }`}
                      >
                        {connecting ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : connected ? (
                          "Disconnect"
                        ) : (
                          "Connect"
                        )}
                      </button>
                      <button
                        onClick={() => removeMcpServer(id)}
                        className="text-[var(--ui-fg-muted)] hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Add new server */}
            <div className="space-y-2 rounded border border-dashed border-[var(--ui-border)] p-3">
              <div className="text-xs font-medium text-[var(--ui-fg-muted)]">Add MCP Server</div>
              <div className="flex gap-2">
                <input
                  value={newServerName}
                  onChange={(e) => setNewServerName(e.target.value)}
                  placeholder="Server name (e.g. filesystem)"
                  className="flex-1 rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2 py-1.5 text-xs outline-none focus:border-[var(--ui-accent)]"
                />
                <input
                  value={newServerCommand}
                  onChange={(e) => setNewServerCommand(e.target.value)}
                  placeholder="Command"
                  className="w-20 rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2 py-1.5 text-xs outline-none focus:border-[var(--ui-accent)]"
                />
              </div>
              <div className="flex gap-2">
                <input
                  value={newServerArgs}
                  onChange={(e) => setNewServerArgs(e.target.value)}
                  placeholder="Arguments (e.g. -y @modelcontextprotocol/server-filesystem /path)"
                  className="flex-1 rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2 py-1.5 font-mono text-xs outline-none focus:border-[var(--ui-accent)]"
                  onKeyDown={(e) => e.key === "Enter" && addMcpServer()}
                />
                <button
                  onClick={addMcpServer}
                  disabled={!newServerName.trim() || !newServerCommand.trim()}
                  className="flex items-center gap-1 rounded bg-[var(--ui-accent)] px-3 py-1.5 text-xs text-white hover:opacity-90 disabled:opacity-50"
                >
                  <Plus className="h-3 w-3" /> Add
                </button>
              </div>
            </div>

            {/* Preset servers */}
            <div className="space-y-1">
              <div className="text-xs font-medium text-[var(--ui-fg-muted)]">Quick Add Presets</div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { name: "filesystem", cmd: "npx", args: "-y @modelcontextprotocol/server-filesystem /" },
                  { name: "fetch", cmd: "uvx", args: "mcp-server-fetch" },
                  { name: "git", cmd: "npx", args: "-y @modelcontextprotocol/server-git" },
                ].filter((p) => !mcpServers[p.name]).map((preset) => (
                  <button
                    key={preset.name}
                    onClick={() => {
                      const config: McpServerConfig = {
                        command: preset.cmd,
                        args: preset.args.split(" "),
                        enabled: true,
                      };
                      const updated = { ...mcpServers, [preset.name]: config };
                      setMcpServers(updated);
                      if (activeWorkspaceId) {
                        sidecarCall("updateWorkspace", {
                          workspaceId: activeWorkspaceId,
                          settings: { ...activeWorkspace?.settings, mcpServers: updated },
                        }).catch(console.error);
                      }
                    }}
                    className="rounded border border-[var(--ui-border)] px-2 py-1 text-[10px] text-[var(--ui-fg-muted)] hover:border-[var(--ui-accent)]/50 hover:text-[var(--ui-accent)]"
                  >
                    + {preset.name}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Guardian */}
      <section className="mb-8">
        <h3 className="mb-3 text-sm font-medium text-[var(--ui-fg-secondary)]">
          Guardian
        </h3>
        <div className="space-y-4 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-elev)] p-4">
          {/* Enable toggle + provider/model */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Bot className="h-4 w-4 text-[var(--ui-accent)]" />
              <span className="text-sm font-medium">LLM Evaluator</span>
            </div>
            <button
              onClick={() => setGuardianEnabled(!guardianConfig.enabled)}
              className={`relative h-5 w-9 rounded-full transition-colors ${
                guardianEnabled
                  ? "bg-[var(--ui-accent)]"
                  : "bg-[var(--ui-border)]"
              }`}
            >
              <span
                className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                  guardianEnabled ? "left-[18px]" : "left-0.5"
                }`}
              />
            </button>
          </div>

          {guardianEnabled && (
            <>
              {/* Provider + Model selectors */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--ui-fg-muted)]">
                    Provider
                  </label>
                  <select
                    value={guardianProvider}
                    onChange={(e) => {
                      setGuardianProvider(e.target.value);
                      const selected = adapters.find((a) => a.id === e.target.value);
                      if (selected?.defaultBaseUrl) {
                        setGuardianBaseUrl(selected.defaultBaseUrl);
                      }
                    }}
                    className="w-full rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-1.5 text-sm outline-none focus:border-[var(--ui-accent)]"
                  >
                    {adapters.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--ui-fg-muted)]">
                    Model
                  </label>
                  <select
                    value={guardianModel}
                    onChange={(e) => setGuardianModel(e.target.value)}
                    className="w-full rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-1.5 text-sm outline-none focus:border-[var(--ui-accent)]"
                  >
                    {guardianModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Base URL */}
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--ui-fg-muted)]">
                  Endpoint URL
                </label>
                <input
                  type="text"
                  value={guardianBaseUrl}
                  onChange={(e) => setGuardianBaseUrl(e.target.value)}
                  className="w-full rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-1.5 text-sm outline-none focus:border-[var(--ui-accent)]"
                />
              </div>

              {/* System prompt (collapsible) */}
              <div>
                <button
                  onClick={() => setShowPrompt(!showPrompt)}
                  className="flex items-center gap-1.5 text-xs font-medium text-[var(--ui-fg-muted)] hover:text-[var(--ui-fg)]"
                >
                  {showPrompt ? (
                    <ChevronDown className="h-3 w-3" />
                  ) : (
                    <ChevronRight className="h-3 w-3" />
                  )}
                  System Prompt
                </button>
                {showPrompt && (
                  <textarea
                    value={guardianPrompt}
                    onChange={(e) => setGuardianPrompt(e.target.value)}
                    rows={8}
                    className="mt-2 w-full resize-y rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] p-3 font-mono text-xs text-[var(--ui-fg)] outline-none focus:border-[var(--ui-accent)]"
                  />
                )}
              </div>
            </>
          )}

          {/* Active rules (collapsible) */}
          <div>
            <button
              onClick={() => setShowRules(!showRules)}
              className="flex items-center gap-1.5 text-xs font-medium text-[var(--ui-fg-muted)] hover:text-[var(--ui-fg)]"
            >
              {showRules ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronRight className="h-3 w-3" />
              )}
              Active Rules ({guardianRules.length})
            </button>
            {showRules && (
              <div className="mt-2 space-y-1">
                {guardianRules.map((rule) => (
                  <div
                    key={rule.name}
                    className="flex items-center justify-between rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <GuardianDecisionIcon decision={rule.decision} />
                        <span className="text-xs font-medium text-[var(--ui-fg)]">
                          {rule.name}
                        </span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[10px] ${severityColor(rule.severity)}`}
                        >
                          {rule.severity}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-[var(--ui-fg-muted)]">
                        {rule.description}
                      </p>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {rule.patterns.map((p) => (
                          <code
                            key={p}
                            className="rounded bg-[var(--ui-bg-elev)] px-1.5 py-0.5 text-[10px] text-[var(--ui-fg-muted)]"
                          >
                            {p}
                          </code>
                        ))}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Test guardian */}
          <div className="border-t border-[var(--ui-border)] pt-4">
            <span className="text-xs font-medium text-[var(--ui-fg-muted)]">
              Test Guardian
            </span>
            <div className="mt-2 flex gap-2">
              <input
                type="text"
                value={guardianTestInput}
                onChange={(e) => setGuardianTestInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && !guardianLoading && handleGuardianTest()}
                placeholder="e.g. execute: rm -rf /"
                className="flex-1 rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-1.5 text-sm outline-none focus:border-[var(--ui-accent)]"
              />
              <button
                onClick={handleGuardianTest}
                disabled={guardianLoading}
                className="rounded border border-[var(--ui-border)] px-3 py-1.5 text-sm hover:bg-[var(--ui-bg)] disabled:opacity-50"
              >
                {guardianLoading ? "Evaluating..." : "Evaluate"}
              </button>
            </div>

            {/* Quorum results — show both rule + LLM when available */}
            {llmResult && (
              <div className="mt-3 space-y-2">
                {/* Rule-based result */}
                <div className="rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] p-3">
                  <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-[var(--ui-fg-muted)]">
                    Rule-based
                  </div>
                  <div className="flex items-center gap-2">
                    <GuardianDecisionIcon decision={llmResult.rule.decision} />
                    <span className="text-sm font-medium">{llmResult.rule.decision}</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${severityColor(llmResult.rule.severity)}`}>
                      {llmResult.rule.severity}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[var(--ui-fg-muted)]">{llmResult.rule.reason}</p>
                </div>

                {/* LLM result */}
                <div className="rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] p-3">
                  <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-[var(--ui-accent)]">
                    LLM ({guardianProvider} / {guardianModel})
                  </div>
                  <div className="flex items-center gap-2">
                    <GuardianDecisionIcon decision={llmResult.llm.decision} />
                    <span className="text-sm font-medium">{llmResult.llm.decision}</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${severityColor(llmResult.llm.severity)}`}>
                      {llmResult.llm.severity}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[var(--ui-fg-muted)]">{llmResult.llm.reason}</p>
                </div>

                {/* Final decision */}
                <div className="rounded border-2 border-[var(--ui-accent)]/30 bg-[var(--ui-bg)] p-3">
                  <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-[var(--ui-fg)]">
                    Final Decision (worst of both)
                  </div>
                  <div className="flex items-center gap-2">
                    <GuardianDecisionIcon decision={llmResult.final.decision} />
                    <span className="text-sm font-medium">{llmResult.final.decision}</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${severityColor(llmResult.final.severity)}`}>
                      {llmResult.final.severity}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[var(--ui-fg-muted)]">{llmResult.final.reason}</p>
                </div>
              </div>
            )}

            {/* Simple result — shown when LLM is disabled */}
            {!llmResult && guardianResult && (
              <div className="mt-3 rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] p-3">
                <div className="flex items-center gap-2">
                  <GuardianDecisionIcon decision={guardianResult.decision} />
                  <span className="text-sm font-medium">
                    {guardianResult.decision}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs ${severityColor(guardianResult.severity)}`}
                  >
                    {guardianResult.severity}
                  </span>
                </div>
                <p className="mt-1 text-xs text-[var(--ui-fg-muted)]">
                  {guardianResult.reason}
                </p>
                {guardianResult.matched_rule && (
                  <p className="mt-1 text-xs text-[var(--ui-fg-muted)]">
                    Rule: {guardianResult.matched_rule}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </section>
      </div>
    </div>
  );
}

// ── Guardian configuration constants ─────────────────────────────────


function AppearanceSection() {
  const uiThemeId = useAppStore((s) => s.preferences.uiThemeId);
  const uiThemeMode = useAppStore((s) => s.preferences.uiThemeMode);
  const contentMode = useAppStore((s) => s.preferences.contentMode);
  const setPreferences = useAppStore((s) => s.setPreferences);

  return (
    <section className="mb-8">
      <h3 className="mb-3 text-sm font-medium text-[var(--ui-fg-secondary)]">
        Appearance
      </h3>
      <div className="space-y-5 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-elev)] p-4">
        {/* UI theme picker — drives application chrome. */}
        <div className="flex items-center gap-3">
          <Palette className="h-4 w-4 shrink-0 text-[var(--ui-accent)]" />
          <div className="flex-1">
            <div className="text-sm font-medium">UI Theme</div>
            <p className="text-[11px] text-[var(--ui-fg-muted)]">
              Re-skins the app chrome from a VSCode color theme.
            </p>
          </div>
          <select
            value={uiThemeId}
            onChange={(e) => setPreferences({ uiThemeId: e.target.value })}
            className="rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-1.5 text-sm outline-none focus:border-[var(--ui-accent)]"
          >
            {BUILTIN_THEMES.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>

        {/* UI mode (light/dark/system) — picks the variant from the bundle. */}
        <div className="flex items-center gap-3">
          <span className="min-w-[120px] text-xs text-[var(--ui-fg-muted)]">
            UI mode
          </span>
          <ModeSegmented
            value={uiThemeMode}
            onChange={(m) => setPreferences({ uiThemeMode: m })}
          />
        </div>

        <div className="border-t border-[var(--ui-border)] pt-4">
          {/* Content mode — independent of UI. White is the default. */}
          <div className="flex items-center gap-3">
            <Eye className="h-4 w-4 shrink-0 text-[var(--ui-fg-muted)]" />
            <div className="flex-1">
              <div className="text-sm font-medium">Rendered Content</div>
              <p className="text-[11px] text-[var(--ui-fg-muted)]">
                How the rendered MDX page reads. Independent from the UI theme.
                Light is the default — agent output is meant to read like a
                webpage.
              </p>
            </div>
            <ModeSegmented
              value={contentMode}
              onChange={(m) => setPreferences({ contentMode: m })}
            />
          </div>
        </div>
      </div>
    </section>
  );
}

function ModeSegmented({
  value,
  onChange,
}: {
  value: ThemeMode;
  onChange: (mode: ThemeMode) => void;
}) {
  const opts: Array<{ id: ThemeMode; label: string; Icon: typeof Sun }> = [
    { id: "light", label: "Light", Icon: Sun },
    { id: "dark", label: "Dark", Icon: Moon },
    { id: "system", label: "System", Icon: Monitor },
  ];
  return (
    <div className="flex items-center gap-0.5 rounded-md border border-[var(--ui-border)] p-0.5">
      {opts.map(({ id, label, Icon }) => (
        <button
          key={id}
          onClick={() => onChange(id)}
          title={label}
          className={`flex items-center gap-1.5 rounded px-2 py-1 text-xs transition-colors ${
            value === id
              ? "bg-[var(--ui-accent)]/15 text-[var(--ui-accent)]"
              : "text-[var(--ui-fg-muted)] hover:text-[var(--ui-fg)]"
          }`}
        >
          <Icon className="h-3.5 w-3.5" />
          {label}
        </button>
      ))}
    </div>
  );
}

function GuardianDecisionIcon({ decision }: { decision: string }) {
  switch (decision) {
    case "Allow":
      return <Shield className="h-4 w-4 text-[var(--ui-success)]" />;
    case "Flag":
      return <ShieldAlert className="h-4 w-4 text-[var(--ui-warning)]" />;
    case "Block":
      return <ShieldX className="h-4 w-4 text-[var(--ui-error)]" />;
    case "Escalate":
      return (
        <ArrowUpCircle className="h-4 w-4 text-[var(--ui-warning)]" />
      );
    default:
      return <Shield className="h-4 w-4" />;
  }
}

function severityColor(severity: string): string {
  switch (severity) {
    case "Low":
      return "bg-[var(--ui-success)]/10 text-[var(--ui-success)]";
    case "Medium":
      return "bg-[var(--ui-warning)]/10 text-[var(--ui-warning)]";
    case "High":
      return "bg-[var(--ui-error)]/10 text-[var(--ui-error)]";
    case "Critical":
      return "bg-[var(--ui-error)]/20 text-[var(--ui-error)]";
    default:
      return "";
  }
}

function SettingsField({
  label,
  value,
  editing,
  editValue,
  onEdit,
  onCancel,
  onChange,
  onSave,
  placeholder,
}: {
  label: string;
  value: string;
  editing: boolean;
  editValue: string;
  onEdit: () => void;
  onCancel: () => void;
  onChange: (v: string) => void;
  onSave: () => void;
  placeholder?: string;
}) {
  return (
    <div className="flex items-center gap-3">
      <span className="min-w-[100px] text-xs text-[var(--ui-fg-muted)]">
        {label}
      </span>
      {editing ? (
        <div className="flex flex-1 items-center gap-2">
          <input
            type="text"
            value={editValue}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") onSave();
              if (e.key === "Escape") onCancel();
            }}
            placeholder={placeholder}
            autoFocus
            className="flex-1 rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2 py-1 text-sm outline-none focus:border-[var(--ui-accent)]"
          />
          <button
            onClick={onSave}
            className="text-[var(--ui-success)] hover:opacity-80"
          >
            <Check size={14} />
          </button>
          <button
            onClick={onCancel}
            className="text-[var(--ui-fg-muted)] hover:text-[var(--ui-fg)]"
          >
            <X size={14} />
          </button>
        </div>
      ) : (
        <div className="group flex flex-1 items-center gap-2">
          <span className="text-sm truncate">{value}</span>
          <button
            onClick={onEdit}
            className="opacity-0 group-hover:opacity-100 text-[var(--ui-fg-muted)] hover:text-[var(--ui-fg)]"
          >
            <Pencil size={12} />
          </button>
        </div>
      )}
    </div>
  );
}

function StatusRow({ label, value }: { label: string; value: string | null }) {
  const isLoading = value === null;
  const isError = !isLoading && (value.startsWith("Error") || value === "Not created");
  const isLocked = value === "Locked";

  return (
    <div className="flex items-center gap-3 text-sm">
      {isLoading ? (
        <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--ui-fg-muted)]" />
      ) : (
        <span
          className={`inline-block h-2 w-2 shrink-0 rounded-full ${
            isError
              ? "bg-[var(--ui-error)]"
              : isLocked
                ? "bg-[var(--ui-warning)]"
                : "bg-[var(--ui-success)]"
          }`}
        />
      )}
      <span className="min-w-[80px] text-[var(--ui-fg-muted)]">
        {label}
      </span>
      {isLoading ? (
        <span className="h-4 w-24 animate-pulse rounded bg-[var(--ui-border)]" />
      ) : (
        <span
          className={
            isError
              ? "text-[var(--ui-error)]"
              : "text-[var(--ui-fg)]"
          }
        >
          {value}
        </span>
      )}
    </div>
  );
}
