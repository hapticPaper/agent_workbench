/**
 * useVaultSecrets — shared hook for vault status + workspace-scoped secrets.
 *
 * Eliminates duplicate vault/secret logic between RunConfigPage and SettingsPage.
 */

import { useState, useEffect, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";

export interface VaultStatus {
  exists: boolean;
  unlocked: boolean;
  biometric_available: boolean;
}

export interface SecretInfo {
  id: string;
  name: string;
  scope: { workspace_id: string; project_id: string | null };
  created_at?: string;
  updated_at?: string;
}

interface UseVaultSecretsResult {
  vaultStatus: VaultStatus | null;
  secrets: SecretInfo[];
  error: string | null;
  refresh: () => Promise<void>;
}

export function useVaultSecrets(activeWorkspaceId: string | null): UseVaultSecretsResult {
  const [vaultStatus, setVaultStatus] = useState<VaultStatus | null>(null);
  const [secrets, setSecrets] = useState<SecretInfo[]>([]);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const status = await invoke<VaultStatus>("vault_status");
      setVaultStatus(status);

      if (status.unlocked) {
        const all = await invoke<SecretInfo[]>("vault_list_secrets");
        const filtered = all.filter(
          (s) =>
            s.scope.workspace_id === activeWorkspaceId ||
            s.scope.workspace_id === "global",
        );
        setSecrets(filtered);
      } else {
        setSecrets([]);
      }
      setError(null);
    } catch (err) {
      setError(`Vault error: ${err}`);
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { vaultStatus, secrets, error, refresh };
}
