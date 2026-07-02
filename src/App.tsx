import { useState, useEffect } from "react";
import { BrowserRouter, Routes, Route } from "react-router";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { AppShell } from "./components/layout/AppShell";
import { AuthoringPage } from "./routes/AuthoringPage";
import { RunConfigPage } from "./routes/RunConfigPage";
import { ExecutionPage } from "./routes/ExecutionPage";
import { ComparisonPage } from "./routes/ComparisonPage";
import { SettingsPage } from "./routes/SettingsPage";
import { GalleryPage } from "./routes/GalleryPage";
import { sidecarCall } from "./lib/sidecar";
import { useAppStore } from "./stores/useAppStore";
import { ThemeProvider } from "./lib/theme/ThemeProvider";
import type { AgentRun, TraceEvent, RunMetrics } from "../shared/types/models";

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 3.0;
const ZOOM_STEP = 1.1;

function clampZoom(z: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
}

function App() {
  const [sidecarConnected, setSidecarConnected] = useState(false);
  const uiZoom = useAppStore((s) => s.preferences.uiZoom ?? 1);
  const setPreferences = useAppStore((s) => s.setPreferences);

  // Apply zoom natively via the Tauri webview so layout reflows correctly.
  useEffect(() => {
    getCurrentWebview()
      .setZoom(uiZoom)
      .catch((err) => console.error("setZoom failed:", err));
  }, [uiZoom]);

  // Cmd/Ctrl + = / - / 0 — VSCode-style zoom shortcuts.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const current = useAppStore.getState().preferences.uiZoom ?? 1;
      // "=" and "+" both mean zoom in; "-" zooms out; "0" resets.
      if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        setPreferences({ uiZoom: clampZoom(current * ZOOM_STEP) });
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        setPreferences({ uiZoom: clampZoom(current / ZOOM_STEP) });
      } else if (e.key === "0") {
        e.preventDefault();
        setPreferences({ uiZoom: 1 });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setPreferences]);

  useEffect(() => {
    let cancelled = false;
    const unlisteners: (() => void)[] = [];

    async function setup() {
      await sidecarCall("ping");
      if (cancelled) return;

      setSidecarConnected(true);
      const store = () => useAppStore.getState();

      let chunkCounter = 0;
      unlisteners.push(
        await listen<{ runId: string; chunk: { content: string } }>(
          "sidecar::run:output_chunk",
          (e) => {
            chunkCounter++;
            console.log(`[DIAG] output_chunk #${chunkCounter}:`, JSON.stringify(e.payload.chunk.content).slice(0, 60), `| event id: ${e.id}`);
            store().appendOutput(e.payload.runId, e.payload.chunk.content);
          },
        ),
      );

      unlisteners.push(
        await listen<{ runId: string; trace: TraceEvent }>(
          "sidecar::run:trace_event",
          (e) => store().appendTraceEvent(e.payload.runId, e.payload.trace),
        ),
      );

      unlisteners.push(
        await listen<{ runId: string; metrics: Partial<RunMetrics> }>(
          "sidecar::run:metrics_update",
          (e) => store().updateMetrics(e.payload.runId, e.payload.metrics),
        ),
      );

      unlisteners.push(
        await listen<{ runId: string; run: AgentRun }>(
          "sidecar::run:completed",
          (e) => {
            store().setRunStatus(e.payload.runId, e.payload.run.status);
          },
        ),
      );

      unlisteners.push(
        await listen<{ runId: string; error: string }>(
          "sidecar::run:error",
          (e) => {
            console.error(`Run ${e.payload.runId} error:`, e.payload.error);
            store().setRunStatus(e.payload.runId, "failed");
          },
        ),
      );

      // If StrictMode unmounted us while we were registering, clean up immediately
      if (cancelled) {
        unlisteners.forEach((fn) => fn());
        unlisteners.length = 0;
        return;
      }

      store().loadSavedRuns();
    }

    setup().catch((err) => {
      console.error("Sidecar setup failed:", err);
      if (!cancelled) setSidecarConnected(false);
    });

    return () => {
      cancelled = true;
      unlisteners.forEach((fn) => fn());
    };
  }, []);

  return (
    <ThemeProvider>
      <BrowserRouter>
        <Routes>
          <Route
            element={<AppShell sidecarConnected={sidecarConnected} />}
          >
            <Route index element={<AuthoringPage />} />
            <Route path="/run" element={<RunConfigPage />} />
            <Route path="/execution/:runId?" element={<ExecutionPage />} />
            <Route path="/compare" element={<ComparisonPage />} />
            <Route path="/gallery" element={<GalleryPage />} />
            <Route path="/settings" element={<SettingsPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </ThemeProvider>
  );
}

export default App;
