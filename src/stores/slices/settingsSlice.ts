import type { StateCreator } from "zustand";
import type { AppStore } from "../useAppStore";
import type { AdapterInfo, SecretEntry } from "../../../shared/types/models";

export interface GuardianConfig {
  enabled: boolean;
  provider: string;
  model: string;
  baseUrl: string;
  systemPrompt: string;
}

export interface UserPreferences {
  theme: "dark" | "light";
  defaultIsolationLevel: "process" | "container" | "auto";
}

export interface SettingsSlice {
  providers: AdapterInfo[];
  secrets: SecretEntry[];
  preferences: UserPreferences;
  guardianConfig: GuardianConfig;
  setProviders: (providers: AdapterInfo[]) => void;
  addProvider: (provider: AdapterInfo) => void;
  removeProvider: (id: string) => void;
  setSecrets: (secrets: SecretEntry[]) => void;
  setPreferences: (prefs: Partial<UserPreferences>) => void;
  setGuardianConfig: (config: Partial<GuardianConfig>) => void;
}

const DEFAULT_GUARDIAN_PROMPT = `You are a security guardian evaluating agent actions for safety.

For each action, analyze:
1. What the action does
2. Its potential blast radius (files, network, system)
3. Whether it matches any known dangerous patterns
4. Whether it could leak secrets or credentials

Respond with a JSON object:
{
  "decision": "Allow" | "Flag" | "Block" | "Escalate",
  "severity": "Low" | "Medium" | "High" | "Critical",
  "reason": "Brief explanation"
}

Rules:
- Block: destructive filesystem ops (rm -rf /, format), exfiltration attempts
- Escalate: privilege escalation (sudo, doas), container escapes
- Flag: network access, env var reads, file writes outside workspace
- Allow: reads, computations, workspace-scoped writes`;

export const createSettingsSlice: StateCreator<
  AppStore,
  [],
  [],
  SettingsSlice
> = (set) => ({
  providers: [],
  secrets: [],
  preferences: {
    theme: "dark",
    defaultIsolationLevel: "auto",
  },
  guardianConfig: {
    enabled: true,
    provider: "ollama",
    model: "",
    baseUrl: "http://localhost:11434",
    systemPrompt: DEFAULT_GUARDIAN_PROMPT,
  },
  setProviders: (providers) => set({ providers }),
  addProvider: (provider) =>
    set((state) => ({ providers: [...state.providers, provider] })),
  removeProvider: (id) =>
    set((state) => ({
      providers: state.providers.filter((p) => p.id !== id),
    })),
  setSecrets: (secrets) => set({ secrets }),
  setPreferences: (prefs) =>
    set((state) => ({
      preferences: { ...state.preferences, ...prefs },
    })),
  setGuardianConfig: (config) =>
    set((state) => ({
      guardianConfig: { ...state.guardianConfig, ...config },
    })),
});
