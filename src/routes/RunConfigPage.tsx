import { useState, useEffect } from "react";
import { useNavigate } from "react-router";
import { invoke } from "@tauri-apps/api/core";
import { sidecarCall } from "../lib/sidecar";
import { useAppStore } from "../stores/useAppStore";
import { useVaultSecrets } from "../hooks/useVaultSecrets";
import { Play, Loader2, ChevronDown, ChevronRight, BookOpen } from "lucide-react";
import type { AgentRun, RunConfig, IsolationLevel, AdapterInfo, AdapterModelInfo } from "../../shared/types/models";

interface SkillInfo {
  id: string;
  name: string;
  path: string;
  content: string;
}

export function RunConfigPage() {
  const navigate = useNavigate();
  const addRun = useAppStore((s) => s.addRun);
  const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId);
  const workspaces = useAppStore((s) => s.workspaces);
  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId);

  // Available adapters from sidecar
  const [adapters, setAdapters] = useState<AdapterInfo[]>([]);
  const [models, setModels] = useState<AdapterModelInfo[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);

  // Form state — pre-fill from workspace defaults
  const [providerId, setProviderId] = useState(
    activeWorkspace?.settings.defaultProviderId ?? "",
  );
  const [modelId, setModelId] = useState(
    activeWorkspace?.settings.defaultModelId ?? "",
  );
  const [prompt, setPrompt] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [temperature, setTemperature] = useState(1.0);
  const [maxTokens, setMaxTokens] = useState(4096);
  const [isolation, setIsolation] = useState<IsolationLevel>(
    activeWorkspace?.settings.defaultIsolationLevel ?? "process",
  );

  // API key — from vault
  const { vaultStatus, secrets, error: vaultError } = useVaultSecrets(activeWorkspaceId ?? null);
  const [selectedSecretId, setSelectedSecretId] = useState<string>("");

  // Skills from workspace
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [selectedSkillIds, setSelectedSkillIds] = useState<Set<string>>(new Set());

  const [launching, setLaunching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Load adapters on mount
  useEffect(() => {
    sidecarCall<AdapterInfo[]>("listAdapters")
      .then((loaded) => {
        setAdapters(loaded);
        // Auto-select first adapter if current selection is empty or invalid
        const validIds = new Set(loaded.map((a) => a.id));
        if (loaded.length > 0 && !validIds.has(providerId)) {
          setProviderId(loaded[0].id);
        }
      })
      .catch((err) => setError(`Failed to list adapters: ${err}`));
  }, []);

  // Load models dynamically when provider or secret changes
  useEffect(() => {
    if (!providerId) return;

    setLoadingModels(true);

    // Resolve API key from vault if a secret is selected (Anthropic/OpenAI need it)
    const fetchModels = async () => {
      let apiKey: string | undefined;
      if (selectedSecretId) {
        try {
          apiKey = await invoke<string>("vault_get_secret_value", { id: selectedSecretId });
        } catch {
          // No key available — some providers (Ollama) don't need one
        }
      }
      return sidecarCall<AdapterModelInfo[]>("listModels", { providerId, apiKey });
    };

    fetchModels()
      .then((fetched) => {
        setModels(fetched);
        if (fetched.length > 0 && !fetched.find((m) => m.id === modelId)) {
          setModelId(fetched[0].id);
        }
      })
      .catch((err) => {
        setModels([]);
        setError(`Failed to list models: ${err}`);
      })
      .finally(() => setLoadingModels(false));
  }, [providerId, selectedSecretId]);

  // Load skills when workspace changes
  useEffect(() => {
    const rootPath = activeWorkspace?.settings.rootPath;
    if (!rootPath) return;
    sidecarCall<SkillInfo[]>("listSkills", { rootPath })
      .then((loaded) => {
        setSkills(loaded);
        // Auto-select the components skill (widget reference) by default
        const componentsSkill = loaded.find((s) => s.name === "components.md");
        if (componentsSkill) {
          setSelectedSkillIds(new Set([componentsSkill.id]));
        } else if (loaded.length === 1) {
          setSelectedSkillIds(new Set([loaded[0].id]));
        }
      })
      .catch((err) => setError(`Failed to list skills: ${err}`));
  }, [activeWorkspace?.settings.rootPath]);

  // Auto-select first secret when secrets become available
  useEffect(() => {
    if (secrets.length > 0 && !selectedSecretId) {
      setSelectedSecretId(secrets[0].id);
    }
  }, [secrets, selectedSecretId]);

  const currentAdapter = adapters.find((a) => a.id === providerId);
  const providerRequiresKey = currentAdapter?.requiresApiKey ?? false;

  const handleLaunch = async () => {
    if (!prompt.trim() && selectedSkillIds.size === 0) {
      setError("Enter a prompt or select a skill");
      return;
    }
    if (providerRequiresKey && !selectedSecretId) {
      setError("Select an API key from the vault");
      return;
    }

    setError(null);
    setLaunching(true);

    try {
      // Get the actual API key value from vault (empty string for keyless providers)
      let apiKey = "";
      if (selectedSecretId) {
        apiKey = await invoke<string>("vault_get_secret_value", {
          id: selectedSecretId,
        });
      }

      const skillIds = Array.from(selectedSkillIds);
      const skillContents = skills
        .filter((s) => selectedSkillIds.has(s.id))
        .map((s) => s.content);

      const effectivePrompt = prompt.trim() || (skillContents.length > 0
        ? "Execute the skill instructions above and produce the requested output."
        : "");

      const config: RunConfig = {
        providerId,
        modelId,
        skillIds,
        playbookId: null,
        prompt: effectivePrompt,
        isolationLevel: isolation,
        secretIds: selectedSecretId ? [selectedSecretId] : [],
        temperature,
        maxTokens,
      };

      const result = await sidecarCall<{ runId: string }>("startRun", {
        config,
        apiKey,
        systemPrompt: systemPrompt.trim() || undefined,
        skillContents: skillContents.length > 0 ? skillContents : undefined,
      });

      // Create a shell run in the store so ExecutionPage can render immediately
      const now = new Date().toISOString();
      const shellRun: AgentRun = {
        id: result.runId,
        workspaceId: activeWorkspaceId ?? "",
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
      addRun(shellRun);
      navigate(`/execution/${result.runId}`);
    } catch (err) {
      setError(String(err));
    } finally {
      setLaunching(false);
    }
  };

  if (!activeWorkspace) {
    return (
      <div className="absolute inset-0 flex items-center justify-center">
        <div className="text-center">
          <p className="text-sm text-[var(--color-text-muted)]">
            Select a workspace first to configure a run.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="absolute inset-0 overflow-auto">
      <div className="mx-auto flex max-w-2xl flex-col gap-6 p-6">
      <div>
        <h1 className="text-lg font-semibold text-[var(--color-text)]">
          Configure Run
        </h1>
        <p className="text-xs text-[var(--color-text-muted)]">
          Workspace: {activeWorkspace.name}
        </p>
      </div>

      {(error || vaultError) && (
        <div className="rounded bg-[var(--color-error)]/10 px-3 py-2 text-sm text-[var(--color-error)]">
          {error || vaultError}
        </div>
      )}

      {/* Provider + Model */}
      <fieldset className="space-y-3">
        <legend className="text-xs font-medium uppercase tracking-wide text-[var(--color-text-muted)]">
          Provider & Model
        </legend>
        <div className="flex gap-3">
          <select
            value={providerId}
            onChange={(e) => setProviderId(e.target.value)}
            className="flex-1 rounded border border-[var(--color-border)] bg-[var(--color-bg-primary)] px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
          >
            {!providerId && <option value="">Select provider…</option>}
            {adapters.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <select
            value={modelId}
            onChange={(e) => setModelId(e.target.value)}
            className="flex-1 rounded border border-[var(--color-border)] bg-[var(--color-bg-primary)] px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
          >
            {loadingModels && <option value="">Loading models…</option>}
            {!loadingModels && models.length === 0 && <option value="">No models available</option>}
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </div>
      </fieldset>

      {/* API Key — only shown when the provider requires one */}
      {providerRequiresKey && (
        <fieldset className="space-y-2">
          <legend className="text-xs font-medium uppercase tracking-wide text-[var(--color-text-muted)]">
            API Key (from Vault)
          </legend>
          {!vaultStatus?.unlocked ? (
            <p className="text-sm text-[var(--color-text-muted)]">
              Vault is locked.{" "}
              <button
                onClick={() => navigate("/settings")}
                className="text-[var(--color-accent)] underline"
              >
                Unlock in Settings
              </button>
            </p>
          ) : secrets.length === 0 ? (
            <p className="text-sm text-[var(--color-text-muted)]">
              No secrets stored.{" "}
              <button
                onClick={() => navigate("/settings")}
                className="text-[var(--color-accent)] underline"
              >
                Add one in Settings
              </button>
            </p>
          ) : (
            <select
              value={selectedSecretId}
              onChange={(e) => setSelectedSecretId(e.target.value)}
              className="w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-primary)] px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
            >
              {secrets.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
        </fieldset>
      )}

      {/* Skills */}
      {skills.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="text-xs font-medium uppercase tracking-wide text-[var(--color-text-muted)]">
            Skills
          </legend>
          <div className="space-y-1.5">
            {skills.map((skill) => {
              const selected = selectedSkillIds.has(skill.id);
              return (
                <button
                  key={skill.id}
                  onClick={() => {
                    const next = new Set(selectedSkillIds);
                    if (selected) next.delete(skill.id);
                    else next.add(skill.id);
                    setSelectedSkillIds(next);
                  }}
                  className={`flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors ${
                    selected
                      ? "border-[var(--color-accent)] bg-[var(--color-accent)]/10 text-[var(--color-accent)]"
                      : "border-[var(--color-border)] bg-[var(--color-bg-primary)] text-[var(--color-text)] hover:border-[var(--color-border-hover)]"
                  }`}
                >
                  <BookOpen className="h-3.5 w-3.5 shrink-0" />
                  <span className="flex-1 truncate">{skill.name}</span>
                  {selected && (
                    <span className="shrink-0 text-[10px] font-medium uppercase tracking-wide">
                      Selected
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {selectedSkillIds.size > 0 && (
            <p className="text-[10px] text-[var(--color-text-muted)]">
              Skill instructions will be injected into the prompt automatically.
            </p>
          )}
        </fieldset>
      )}

      {/* Prompt */}
      <fieldset className="space-y-2">
        <legend className="text-xs font-medium uppercase tracking-wide text-[var(--color-text-muted)]">
          Prompt
        </legend>
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={selectedSkillIds.size > 0 ? "Additional instructions (optional when using a skill)" : "What should the agent do?"}
          rows={selectedSkillIds.size > 0 ? 3 : 6}
          className="w-full resize-y rounded border border-[var(--color-border)] bg-[var(--color-bg-primary)] px-3 py-2 font-mono text-sm outline-none focus:border-[var(--color-accent)]"
        />
      </fieldset>

      {/* Advanced Options */}
      <div>
        <button
          onClick={() => setShowAdvanced(!showAdvanced)}
          className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
        >
          {showAdvanced ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
          Advanced Options
        </button>
        {showAdvanced && (
          <div className="mt-3 space-y-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-4">
            <div>
              <label className="mb-1 block text-xs text-[var(--color-text-muted)]">
                System Prompt
              </label>
              <textarea
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                placeholder="Optional system prompt to guide agent behavior"
                rows={3}
                className="w-full resize-y rounded border border-[var(--color-border)] bg-[var(--color-bg-primary)] px-3 py-2 font-mono text-sm outline-none focus:border-[var(--color-accent)]"
              />
            </div>
            <div className="flex gap-4">
              <div className="flex-1">
                <label className="mb-1 flex items-baseline justify-between text-xs text-[var(--color-text-muted)]">
                  <span>Temperature</span>
                  <span className="font-mono text-[var(--color-text)]">{temperature.toFixed(1)}</span>
                </label>
                <input
                  type="range"
                  min="0"
                  max="2"
                  step="0.1"
                  value={temperature}
                  onChange={(e) => setTemperature(parseFloat(e.target.value))}
                  className="w-full accent-[var(--color-accent)]"
                />
                <div className="mt-0.5 flex justify-between text-[10px] text-[var(--color-text-muted)]">
                  <span>Precise</span>
                  <span>Creative</span>
                </div>
              </div>
              <div className="flex-1">
                <label className="mb-1 block text-xs text-[var(--color-text-muted)]">
                  Max Tokens
                </label>
                <input
                  type="number"
                  min={1}
                  max={200000}
                  value={maxTokens}
                  onChange={(e) => {
                    const v = parseInt(e.target.value);
                    if (!isNaN(v) && v > 0) setMaxTokens(Math.min(v, 200000));
                  }}
                  className="w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-primary)] px-3 py-1.5 text-sm outline-none focus:border-[var(--color-accent)]"
                />
                <p className="mt-0.5 text-[10px] text-[var(--color-text-muted)]">1 &ndash; 200,000</p>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--color-text-muted)]">
                Isolation Level
              </label>
              <select
                value={isolation}
                onChange={(e) =>
                  setIsolation(e.target.value as IsolationLevel)
                }
                className="w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-primary)] px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
              >
                <option value="process">Process &mdash; lightweight, OS-level isolation</option>
                <option value="container">Container &mdash; Docker/Podman sandbox</option>
                <option value="auto">Auto &mdash; escalate based on risk</option>
              </select>
            </div>
          </div>
        )}
      </div>

      {/* Launch */}
      <button
        onClick={handleLaunch}
        disabled={launching || (!prompt.trim() && selectedSkillIds.size === 0)}
        className="flex items-center justify-center gap-2 rounded bg-[var(--color-accent)] px-4 py-2.5 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
      >
        {launching ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Play className="h-4 w-4" />
        )}
        {launching ? "Launching..." : "Launch Run"}
      </button>
      </div>
    </div>
  );
}
