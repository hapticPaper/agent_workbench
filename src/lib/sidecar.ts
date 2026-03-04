/**
 * Sidecar client — thin wrapper over Tauri invoke commands.
 * The Rust backend spawns and manages the Bun sidecar process;
 * the frontend simply calls methods through Tauri IPC.
 */

import { invoke } from "@tauri-apps/api/core";

export async function sidecarCall<T = unknown>(
  method: string,
  params?: unknown,
): Promise<T> {
  return invoke<T>("sidecar_call", {
    method,
    params: params ?? null,
  });
}

export async function sidecarStatus(): Promise<boolean> {
  return invoke<boolean>("sidecar_status");
}
