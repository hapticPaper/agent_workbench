import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { sidecarCall } from "../lib/sidecar";
import { useAppStore } from "../stores/useAppStore";
import { useVaultSecrets } from "../hooks/useVaultSecrets";
import {
  Play,
  Loader2,
  ChevronDown,
  ChevronRight,
  BookOpen,
  Plus,
  X,
  Check,
  Cpu,
  FolderOpen,
  FileInput,
  Pencil,
} from "lucide-react";
import type {
  AgentRun,
  RunConfig,
  IsolationLevel,
  AdapterInfo,
  AdapterModelInfo,
  RunInputFile,
} from "../../shared/types/models";

interface SkillInfo {
  id: string;
  name: string;
  path: string;
  relativePath: string;
  content: string;
}

// ── Dropdown skill picker ───────────────────────────────────────────

function SkillPicker({
  skills,
  selectedIds,
  onChange,
}: {
  skills: SkillInfo[];
  selectedIds: Set<string>;
  onChange: (ids: Set<string>) => void;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  const toggle = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange(next);
  };

  const remove = (id: string) => {
    const next = new Set(selectedIds);
    next.delete(id);
    onChange(next);
  };

  const selectedSkills = skills.filter((s) => selectedIds.has(s.id));

  return (
    <fieldset className="space-y-2">
      <legend className="text-xs font-medium uppercase tracking-wide text-[var(--ui-fg-muted)]">
        Skills
      </legend>

      {/* Selected skill chips */}
      {selectedSkills.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selectedSkills.map((skill) => (
            <span
              key={skill.id}
              className="flex items-center gap-1.5 rounded-full border border-[var(--ui-accent)]/40 bg-[var(--ui-accent)]/10 px-2.5 py-1 text-xs text-[var(--ui-accent)]"
            >
              <BookOpen className="h-3 w-3" />
              {skill.name}
              <button
                onClick={() => remove(skill.id)}
                className="ml-0.5 rounded-full p-0.5 hover:bg-[var(--ui-accent)]/20"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Dropdown trigger + menu */}
      <div ref={containerRef} className="relative">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          className="flex w-full items-center justify-between rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-sm text-[var(--ui-fg-muted)] hover:border-[var(--ui-border-hover)]"
        >
          <span className="flex items-center gap-2">
            <Plus className="h-3.5 w-3.5" />
            {skills.length === 0 ? "No skills in workspace" : "Add skill…"}
          </span>
          <ChevronDown
            className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`}
          />
        </button>

        {open && skills.length > 0 && (
          <div className="absolute z-50 mt-1 max-h-64 w-full overflow-auto rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] py-1 shadow-lg">
            {skills.map((skill) => {
              const selected = selectedIds.has(skill.id);
              return (
                <button
                  key={skill.id}
                  type="button"
                  onClick={() => toggle(skill.id)}
                  className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm transition-colors ${
                    selected
                      ? "bg-[var(--ui-accent)]/10 text-[var(--ui-accent)]"
                      : "text-[var(--ui-fg)] hover:bg-[var(--ui-bg-elev)]"
                  }`}
                >
                  <div className="flex h-4 w-4 shrink-0 items-center justify-center">
                    {selected ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <BookOpen className="h-3 w-3 opacity-40" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate">{skill.name}</div>
                    {skill.relativePath !== skill.name && (
                      <div className="truncate text-[10px] text-[var(--ui-fg-muted)]">
                        {skill.relativePath}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {selectedIds.size > 0 && (
        <p className="text-[10px] text-[var(--ui-fg-muted)]">
          Skill instructions will be injected into the prompt automatically.
        </p>
      )}
    </fieldset>
  );
}

// ── RunConfigPage ───────────────────────────────────────────────────

export function RunConfigPage() {
  const navigate = useNavigate();
  const addRun = useAppStore((s) => s.addRun);
  const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId);
  const workspaces = useAppStore((s) => s.workspaces);
  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId);
  const rerunConfig = useAppStore((s) => s.rerunConfig);
  const setRerunConfig = useAppStore((s) => s.setRerunConfig);

  // Snapshot rerunConfig on mount — consumed once after data loads
  const pendingRerun = useRef(rerunConfig);
  useEffect(() => {
    if (rerunConfig) {
      pendingRerun.current = rerunConfig;
      setRerunConfig(null);
    }
  }, []);

  // Available adapters from sidecar
  const [adapters, setAdapters] = useState<AdapterInfo[]>([]);
  const [models, setModels] = useState<AdapterModelInfo[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);

  // Form state — initialized from rerunConfig or workspace defaults
  const rc = pendingRerun.current;
  const [providerId, setProviderId] = useState(
    rc?.providerId ?? activeWorkspace?.settings.defaultProviderId ?? "",
  );
  const [modelId, setModelId] = useState(
    rc?.modelId ?? activeWorkspace?.settings.defaultModelId ?? "",
  );
  const [baseUrl, setBaseUrl] = useState(rc?.baseUrl ?? "");
  const [prompt, setPrompt] = useState(rc?.prompt ?? "");
  const [systemPrompt, setSystemPrompt] = useState(rc?.systemPrompt ?? "");
  const [temperature, setTemperature] = useState(rc?.temperature ?? 1.0);
  const [maxTokens, setMaxTokens] = useState(rc?.maxTokens ?? 4096);
  const [effort, setEffort] = useState<string>(rc?.effort ?? "default");
  const [chromeIntegration, setChromeIntegration] = useState(
    rc?.chromeIntegration ?? true,
  );
  const [isolation, setIsolation] = useState<IsolationLevel>(
    rc?.isolationLevel ?? activeWorkspace?.settings.defaultIsolationLevel ?? "process",
  );

  // API key — from vault
  const { vaultStatus, secrets, error: vaultError } = useVaultSecrets(activeWorkspaceId ?? null);
  const [selectedSecretId, setSelectedSecretId] = useState<string>(
    rc?.secretIds?.[0] ?? "",
  );

  // Skills from workspace
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [selectedSkillIds, setSelectedSkillIds] = useState<Set<string>>(
    rc ? new Set(rc.skillIds) : new Set(),
  );

  // MCP server state
  const [mcpServers, setMcpServers] = useState<{ id: string; name: string; toolCount: number }[]>([]);
  const [enabledServerIds, setEnabledServerIds] = useState<Set<string>>(
    rc?.enabledServers ? new Set(rc.enabledServers) : new Set(),
  );

  // Input files
  const [inputFiles, setInputFiles] = useState<RunInputFile[]>(rc?.inputFiles ?? []);
  const [inplace, setInplace] = useState(rc?.inplace ?? false);

  // Run label
  const [label, setLabel] = useState("");

  const [launching, setLaunching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(
    !!rc && (!!rc.systemPrompt || rc.temperature !== 1.0 || rc.maxTokens !== 4096 || !!rc.baseUrl),
  );

  // Load adapters on mount — respects rerun providerId
  useEffect(() => {
    sidecarCall<AdapterInfo[]>("listAdapters")
      .then((loaded) => {
        setAdapters(loaded);
        // Only auto-select if no provider is set (not a rerun)
        if (!providerId && loaded.length > 0) {
          setProviderId(loaded[0].id);
        }
      })
      .catch((err) => setError(`Failed to list adapters: ${err}`));
  }, []);

  // Custom endpoint: only applied when user clicks "Connect".
  const [committedBaseUrl, setCommittedBaseUrl] = useState(baseUrl);
  const connectEndpoint = () => {
    // Normalize protocol casing (e.g. "Https://" → "https://")
    const normalized = baseUrl.replace(/^[a-zA-Z]+:\/\//, (m) => m.toLowerCase());
    setBaseUrl(normalized);
    setCommittedBaseUrl(normalized);
  };
  const disconnectEndpoint = () => {
    setBaseUrl("");
    setCommittedBaseUrl("");
  };

  // Load models dynamically when provider, secret, or baseUrl changes.
  // Uses a staleness flag so old in-flight requests don't clobber newer results.
  useEffect(() => {
    if (!providerId) return;

    let stale = false;
    setLoadingModels(true);

    const fetchModels = async () => {
      let apiKey: string | undefined;
      if (selectedSecretId) {
        try {
          apiKey = await invoke<string>("vault_get_secret_value", { id: selectedSecretId });
        } catch {
          // No key available — some providers (Ollama) don't need one
        }
      }
      return sidecarCall<AdapterModelInfo[]>("listModels", {
        providerId,
        apiKey,
        baseUrl: committedBaseUrl || undefined,
      });
    };

    fetchModels()
      .then((fetched) => {
        if (stale) return;
        setModels(fetched);
        // Only auto-select first model if current modelId isn't in the list
        if (fetched.length > 0 && !fetched.find((m) => m.id === modelId)) {
          setModelId(fetched[0].id);
        }
      })
      .catch((err) => {
        if (stale) return;
        setModels([]);
        setError(`Failed to list models: ${err}`);
      })
      .finally(() => {
        if (!stale) setLoadingModels(false);
      });

    return () => { stale = true; };
  }, [providerId, selectedSecretId, committedBaseUrl]);

  // Load skills when workspace changes — respects rerun skill selection
  useEffect(() => {
    const rootPath = activeWorkspace?.settings.rootPath || undefined;
    sidecarCall<SkillInfo[]>("listSkills", { rootPath })
      .then((loaded) => {
        setSkills(loaded);
        // Only auto-select if no skills were pre-selected (not a rerun)
        if (selectedSkillIds.size === 0) {
          const componentsSkill = loaded.find((s) =>
            s.name === "components" || s.name === "components.md"
          );
          if (componentsSkill) {
            setSelectedSkillIds(new Set([componentsSkill.id]));
          } else if (loaded.length === 1) {
            setSelectedSkillIds(new Set([loaded[0].id]));
          }
        }
      })
      .catch((err) => setError(`Failed to list skills: ${err}`));
  }, [activeWorkspace?.settings.rootPath]);

  // Load connected + builtin MCP servers — respects rerun server selection
  useEffect(() => {
    Promise.all([
      sidecarCall<string[]>("mcpListConnected"),
      sidecarCall<{ id: string; name: string }[]>("mcpListBuiltin").catch(() => []),
    ]).then(async ([connectedIds, builtins]) => {
      const servers: { id: string; name: string; toolCount: number }[] = [];
      // Connected servers — we can count their tools
      for (const id of connectedIds) {
        const tools = await sidecarCall<any[]>("mcpListTools", { serverIds: [id] });
        servers.push({ id, name: id, toolCount: tools.length });
      }
      // Builtin servers not yet connected (e.g. playwright — connects on-demand)
      for (const b of builtins) {
        if (!connectedIds.includes(b.id)) {
          servers.push({ id: b.id, name: b.name, toolCount: 0 });
        }
      }
      setMcpServers(servers);
      // Auto-enable all by default
      if (enabledServerIds.size === 0) {
        setEnabledServerIds(new Set(servers.map((s) => s.id)));
      }
    }).catch(() => {
      // MCP not configured — that's fine
    });
  }, []);

  // Auto-select first secret when secrets become available
  useEffect(() => {
    if (secrets.length > 0 && !selectedSecretId) {
      setSelectedSecretId(secrets[0].id);
    }
  }, [secrets, selectedSecretId]);

  const currentAdapter = adapters.find((a) => a.id === providerId);
  const providerRequiresKey = currentAdapter?.requiresApiKey ?? false;
  const adapterUsesBaseUrl = currentAdapter?.defaultBaseUrl !== undefined;
  const cliMissing = providerId === "claude-cli" && modelId === "__not_installed__";

  const pickFiles = async () => {
    const selected = await open({ multiple: true, directory: false });
    if (!selected) return;
    const paths = Array.isArray(selected) ? selected : [selected];
    setInputFiles((prev) => {
      const existing = new Set(prev.map((f) => f.path));
      const added = paths
        .filter((p) => !existing.has(p))
        .map((p) => ({ path: p, isDirectory: false }));
      return [...prev, ...added];
    });
  };

  const pickFolder = async () => {
    const selected = await open({ multiple: false, directory: true });
    if (!selected) return;
    const path = Array.isArray(selected) ? selected[0] : selected;
    if (!path) return;
    setInputFiles((prev) => {
      if (prev.some((f) => f.path === path)) return prev;
      return [...prev, { path, isDirectory: true }];
    });
  };

  const removeInputFile = (path: string) => {
    setInputFiles((prev) => prev.filter((f) => f.path !== path));
  };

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
        baseUrl,
        skillIds,
        playbookId: null,
        prompt: effectivePrompt,
        systemPrompt: systemPrompt.trim(),
        isolationLevel: isolation,
        secretIds: selectedSecretId ? [selectedSecretId] : [],
        temperature,
        maxTokens,
        ...(providerId === "claude-cli" && effort !== "default"
          ? { effort: effort as RunConfig["effort"] }
          : {}),
        ...(providerId === "claude-cli" ? { chromeIntegration } : {}),
        maxToolTurns: 25,
        enabledServers: Array.from(enabledServerIds),
        inputFiles,
        inplace,
      };

      const run = await sidecarCall<AgentRun>("startRun", {
        config,
        workspaceId: activeWorkspaceId ?? "",
        apiKey,
        label: label.trim() || undefined,
        skillContents: skillContents.length > 0 ? skillContents : undefined,
        mcpServerConfigs: activeWorkspace?.settings.mcpServers,
      });

      addRun(run);
      navigate(`/execution/${run.id}`);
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
          <p className="text-sm text-[var(--ui-fg-muted)]">
            Select a workspace first to configure a run.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="absolute inset-0 flex flex-col">
      {/* Sticky launch bar */}
      <div className="shrink-0 border-b border-[var(--ui-border)] bg-[var(--ui-bg)] px-6 py-3">
        <div className="mx-auto flex max-w-2xl items-center justify-between">
          <div>
            <h1 className="text-lg font-semibold text-[var(--ui-fg)]">
              Configure Run
            </h1>
            <p className="text-xs text-[var(--ui-fg-muted)]">
              Workspace: {activeWorkspace.name}
            </p>
          </div>
          <button
            onClick={handleLaunch}
            disabled={launching || cliMissing || (!prompt.trim() && selectedSkillIds.size === 0)}
            className="flex items-center gap-2 rounded bg-[var(--ui-accent)] px-5 py-2.5 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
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

      <div className="flex-1 overflow-auto">
        <div className="mx-auto flex max-w-2xl flex-col gap-6 p-6">

          {(error || vaultError) && (
            <div className="rounded bg-[var(--ui-error)]/10 px-3 py-2 text-sm text-[var(--ui-error)]">
              {error || vaultError}
            </div>
          )}

          {/* Run Label */}
          <fieldset className="space-y-2">
            <legend className="text-xs font-medium uppercase tracking-wide text-[var(--ui-fg-muted)]">
              Label
            </legend>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Numerai pipeline v2, baseline comparison..."
              className="w-full rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-sm outline-none placeholder:text-[var(--ui-fg-muted)]/50 focus:border-[var(--ui-accent)]"
            />
          </fieldset>

          {/* Provider + Model */}
          <fieldset className="space-y-3">
            <legend className="text-xs font-medium uppercase tracking-wide text-[var(--ui-fg-muted)]">
              Provider & Model
            </legend>
            <div className="flex gap-3">
              <select
                value={providerId}
                onChange={(e) => setProviderId(e.target.value)}
                className="flex-1 rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-sm outline-none focus:border-[var(--ui-accent)]"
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
                className="flex-1 rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-sm outline-none focus:border-[var(--ui-accent)]"
              >
                {loadingModels && <option value="">Loading models…</option>}
                {!loadingModels && models.length === 0 && (
                  <option value="">No models available</option>
                )}
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>
            {adapterUsesBaseUrl && (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder={currentAdapter?.defaultBaseUrl ?? "Custom endpoint URL"}
                  className="w-full rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-1.5 text-xs font-mono outline-none focus:border-[var(--ui-accent)] text-[var(--ui-fg)] placeholder:text-[var(--ui-fg-muted)]/50"
                />
                {committedBaseUrl ? (
                  <button
                    type="button"
                    onClick={disconnectEndpoint}
                    className="shrink-0 rounded border border-[var(--ui-error)]/40 px-3 py-1.5 text-xs font-medium text-[var(--ui-error)] hover:bg-[var(--ui-error)]/10"
                  >
                    Reset
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={connectEndpoint}
                    disabled={!baseUrl.trim() || loadingModels}
                    className="shrink-0 rounded bg-[var(--ui-accent)] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
                  >
                    {loadingModels ? "…" : "Connect"}
                  </button>
                )}
              </div>
            )}
            {providerId === "claude-cli" && !cliMissing && (
              <>
                <p className="rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-xs text-[var(--ui-fg-muted)]">
                  Uses your Claude Max subscription via the local <code className="font-mono">claude</code> CLI.
                  All tool permissions are auto-accepted (<code className="font-mono">--permission-mode bypassPermissions</code>) so the run never blocks on a prompt.
                  External MCP servers toggled below (e.g. playwright) are forwarded to the CLI (<code className="font-mono">--mcp-config</code>) and replace its personal server config for the run.
                  Built-in fetch/filesystem tools aren't forwarded — the CLI has its own.
                </p>
                <div className="flex items-center gap-3">
                  <label className="min-w-[120px] text-xs text-[var(--ui-fg-muted)]">
                    Effort
                  </label>
                  <select
                    value={effort}
                    onChange={(e) => setEffort(e.target.value)}
                    className="flex-1 rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-1.5 text-sm outline-none focus:border-[var(--ui-accent)]"
                  >
                    <option value="default">Default (CLI choice)</option>
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="xhigh">Extra high</option>
                    <option value="max">Max</option>
                  </select>
                </div>
                <label className="flex items-center gap-3 text-xs text-[var(--ui-fg-muted)]">
                  <span className="min-w-[120px]">Chrome</span>
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={chromeIntegration}
                      onChange={(e) => setChromeIntegration(e.target.checked)}
                      className="accent-[var(--ui-accent)]"
                    />
                    Enable Claude in Chrome (<code className="font-mono">--chrome</code>) — the agent can drive your Chrome via the extension
                  </span>
                </label>
              </>
            )}
            {cliMissing && (
              <p className="rounded border border-[var(--ui-error)]/40 bg-[var(--ui-error)]/5 px-3 py-2 text-xs text-[var(--ui-error)]">
                Claude CLI not installed. Install from <a href="https://claude.com/code" target="_blank" rel="noopener noreferrer" className="underline">claude.com/code</a> and reload.
              </p>
            )}
          </fieldset>

          {/* API Key */}
          {providerRequiresKey && (
            <fieldset className="space-y-2">
              <legend className="text-xs font-medium uppercase tracking-wide text-[var(--ui-fg-muted)]">
                API Key (from Vault)
              </legend>
              {!vaultStatus?.unlocked ? (
                <p className="text-sm text-[var(--ui-fg-muted)]">
                  Vault is locked.{" "}
                  <button
                    onClick={() => navigate("/settings")}
                    className="text-[var(--ui-accent)] underline"
                  >
                    Unlock in Settings
                  </button>
                </p>
              ) : secrets.length === 0 ? (
                <p className="text-sm text-[var(--ui-fg-muted)]">
                  No secrets stored.{" "}
                  <button
                    onClick={() => navigate("/settings")}
                    className="text-[var(--ui-accent)] underline"
                  >
                    Add one in Settings
                  </button>
                </p>
              ) : (
                <select
                  value={selectedSecretId}
                  onChange={(e) => setSelectedSecretId(e.target.value)}
                  className="w-full rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-sm outline-none focus:border-[var(--ui-accent)]"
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

          {/* Skills — dropdown multi-select */}
          <SkillPicker
            skills={skills}
            selectedIds={selectedSkillIds}
            onChange={setSelectedSkillIds}
          />

          {/* Tools (MCP Servers) */}
          {mcpServers.length > 0 && (
            <fieldset className="space-y-2">
              <legend className="text-xs font-medium uppercase tracking-wide text-[var(--ui-fg-muted)]">
                Tools (MCP Servers)
              </legend>
              <div className="flex flex-wrap gap-1.5">
                {mcpServers.map((server) => {
                  const enabled = enabledServerIds.has(server.id);
                  return (
                    <button
                      key={server.id}
                      type="button"
                      onClick={() => {
                        const next = new Set(enabledServerIds);
                        if (enabled) next.delete(server.id);
                        else next.add(server.id);
                        setEnabledServerIds(next);
                      }}
                      className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors ${
                        enabled
                          ? "border-[var(--ui-accent)]/40 bg-[var(--ui-accent)]/10 text-[var(--ui-accent)]"
                          : "border-[var(--ui-border)] text-[var(--ui-fg-muted)] opacity-60"
                      }`}
                    >
                      <Cpu className="h-3 w-3" />
                      {server.name}
                      <span className="text-[10px] opacity-70">
                        ({server.toolCount} tools)
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="text-[10px] text-[var(--ui-fg-muted)]">
                Toggle which MCP servers provide tools for this run. Configure servers in Settings.
              </p>
            </fieldset>
          )}

          {/* Input Files */}
          <fieldset className="space-y-2">
            <legend className="text-xs font-medium uppercase tracking-wide text-[var(--ui-fg-muted)]">
              Input Files
            </legend>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={pickFiles}
                className="flex items-center gap-1.5 rounded border border-[var(--ui-border)] px-2.5 py-1 text-xs text-[var(--ui-fg-muted)] hover:border-[var(--ui-accent)]/50 hover:text-[var(--ui-fg)]"
              >
                <FileInput className="h-3 w-3" /> Add Files
              </button>
              <button
                type="button"
                onClick={pickFolder}
                className="flex items-center gap-1.5 rounded border border-[var(--ui-border)] px-2.5 py-1 text-xs text-[var(--ui-fg-muted)] hover:border-[var(--ui-accent)]/50 hover:text-[var(--ui-fg)]"
              >
                <FolderOpen className="h-3 w-3" /> Add Folder
              </button>
            </div>
            {inputFiles.length > 0 && (
              <div className="space-y-1">
                {inputFiles.map((f) => (
                  <div
                    key={f.path}
                    className="flex items-center gap-2 rounded border border-[var(--ui-border)] bg-[var(--ui-bg-elev)] px-2.5 py-1.5 text-xs"
                  >
                    {f.isDirectory ? (
                      <FolderOpen className="h-3 w-3 shrink-0 text-[var(--ui-accent)]" />
                    ) : (
                      <FileInput className="h-3 w-3 shrink-0 text-[var(--ui-fg-muted)]" />
                    )}
                    <span className="flex-1 truncate font-mono text-[var(--ui-fg)]">{f.path}</span>
                    <button
                      type="button"
                      onClick={() => removeInputFile(f.path)}
                      className="text-[var(--ui-fg-muted)] hover:text-[var(--ui-error)]"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
                <label className="flex cursor-pointer items-center gap-2 pt-1 text-xs text-[var(--ui-fg-muted)]">
                  <div
                    onClick={() => setInplace((v) => !v)}
                    className={`relative h-4 w-7 rounded-full transition-colors ${inplace ? "bg-[var(--ui-accent)]" : "bg-[var(--ui-border)]"}`}
                  >
                    <div className={`absolute top-0.5 h-3 w-3 rounded-full bg-white shadow transition-transform ${inplace ? "translate-x-3" : "translate-x-0.5"}`} />
                  </div>
                  <Pencil className="h-3 w-3" />
                  In-place modification — agent edits copies; review &amp; merge before overwriting originals
                </label>
              </div>
            )}
          </fieldset>

          {/* Prompt */}
          <fieldset className="space-y-2">
            <legend className="text-xs font-medium uppercase tracking-wide text-[var(--ui-fg-muted)]">
              Prompt
            </legend>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                selectedSkillIds.size > 0
                  ? "Additional instructions (optional when using a skill)"
                  : "What should the agent do?"
              }
              rows={selectedSkillIds.size > 0 ? 3 : 6}
              className="w-full resize-y rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 font-mono text-sm outline-none focus:border-[var(--ui-accent)]"
            />
          </fieldset>

          {/* Advanced Options */}
          <div>
            <button
              onClick={() => setShowAdvanced(!showAdvanced)}
              className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-[var(--ui-fg-muted)] hover:text-[var(--ui-fg)]"
            >
              {showAdvanced ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronRight className="h-3 w-3" />
              )}
              Advanced Options
            </button>
            {showAdvanced && (
              <div className="mt-3 space-y-3 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-elev)] p-4">
                <div>
                  <label className="mb-1 block text-xs text-[var(--ui-fg-muted)]">
                    System Prompt
                  </label>
                  <textarea
                    value={systemPrompt}
                    onChange={(e) => setSystemPrompt(e.target.value)}
                    placeholder="Optional system prompt to guide agent behavior"
                    rows={3}
                    className="w-full resize-y rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 font-mono text-sm outline-none focus:border-[var(--ui-accent)]"
                  />
                </div>
                <div className="flex gap-4">
                  <div className="flex-1">
                    <label className="mb-1 flex items-baseline justify-between text-xs text-[var(--ui-fg-muted)]">
                      <span>Temperature</span>
                      <span className="font-mono text-[var(--ui-fg)]">
                        {temperature.toFixed(1)}
                      </span>
                    </label>
                    <input
                      type="range"
                      min="0"
                      max="2"
                      step="0.1"
                      value={temperature}
                      onChange={(e) => setTemperature(parseFloat(e.target.value))}
                      className="w-full accent-[var(--ui-accent)]"
                    />
                    <div className="mt-0.5 flex justify-between text-[10px] text-[var(--ui-fg-muted)]">
                      <span>Precise</span>
                      <span>Creative</span>
                    </div>
                  </div>
                  <div className="flex-1">
                    <label className="mb-1 block text-xs text-[var(--ui-fg-muted)]">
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
                      className="w-full rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-1.5 text-sm outline-none focus:border-[var(--ui-accent)]"
                    />
                    <p className="mt-0.5 text-[10px] text-[var(--ui-fg-muted)]">
                      1 &ndash; 200,000
                    </p>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[var(--ui-fg-muted)]">
                    Isolation Level
                  </label>
                  <select
                    value={isolation}
                    onChange={(e) =>
                      setIsolation(e.target.value as IsolationLevel)
                    }
                    className="w-full rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-sm outline-none focus:border-[var(--ui-accent)]"
                  >
                    <option value="process">
                      Process &mdash; lightweight, OS-level isolation
                    </option>
                    <option value="container">
                      Container &mdash; Docker/Podman sandbox
                    </option>
                    <option value="auto">
                      Auto &mdash; escalate based on risk
                    </option>
                  </select>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
