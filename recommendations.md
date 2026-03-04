# Recommendations

This doc is based on a read-through of the repo (UI in `src/`, Bun sidecar in `sidecar/`, and the Tauri host in `src-tauri/`). Each item tries to be concrete by pointing at the file(s) involved.

## UX improvements (more intuitive / easier to use)

- Make navigation more discoverable. The sidebar is icon-only (`src/components/layout/Sidebar.tsx`), which is hard to learn without hovering. Consider an “expanded” mode with labels, or a tooltip that also shows a keyboard shortcut (if added).
- Unify workspace management UX. Workspace create/delete/edit flows exist in multiple places (`src/components/layout/Sidebar.tsx`, `src/routes/AuthoringPage.tsx`, `src/routes/SettingsPage.tsx`). A single modal + a consistent entry point (e.g., from the sidebar) would reduce cognitive load.
- Improve the file tree affordances. Right-click-to-create inside a directory in `FileTreePanel` is easy to miss (`src/components/authoring/FileTreePanel.tsx`). Consider an inline “+” button on hover (or a real context menu) plus rename/delete actions.
- Upgrade the editor experience. The authoring editor is currently a plain `<textarea>` (`src/routes/AuthoringPage.tsx`). A lightweight embedded editor (CodeMirror/Monaco) would add syntax highlighting, find/replace, soft-wrap toggles, and better selection behavior for MDX.
- Add a “first run” checklist or guided empty states. You already have good empty states (no workspace / no root path), but there’s no “what next?” after that (e.g., “Import a skill”, “Open `skills/components.md`”, “Configure provider + model”, “Run”). The best place is the main Authoring view (`src/routes/AuthoringPage.tsx`) and Run Config (`src/routes/RunConfigPage.tsx`).
- Run config clarity:
  - When a provider requires a key, show that requirement earlier (near provider selection) and disable Launch with a clear reason until unlocked (`src/routes/RunConfigPage.tsx`).
  - Consider showing a preview of selected skills (collapsed) so the user can sanity check what will be injected.
- Execution usability:
  - Add a “Copy raw output” button and a “Download as .md/.mdx” action (`src/routes/ExecutionPage.tsx`).
  - Trace events are currently non-interactive summaries; making them expandable (show input/output/metadata) would make debugging tool usage much easier.
- Settings page complexity. `src/routes/SettingsPage.tsx` is doing a lot (vault, workspace settings, guardian config, sandbox status, rule browsing). Splitting into sections/tabs would make it easier to find things and reduce scroll fatigue.

## Functional improvements (correctness / refactors / DRY)

### Glaring issues / footguns

- *Runs may not belong to any workspace on disk.* The sidecar runner creates runs with `workspaceId: ""` (`sidecar/src/agents/runner.ts`). Since persistence and filtering are workspace-aware (`sidecar/src/storage/runs.ts`, `src/stores/slices/executionSlice.ts`, `src/routes/ComparisonPage.tsx`), this can lead to “missing runs” in filtered views and makes workspace-scoped history unreliable.
- *Potential response mix-ups under concurrent Tauri invokes.* `SidecarManager::call()` reads the next JSON-RPC response off a shared channel without verifying the `id` matches the request it just sent, and it releases the writer lock before waiting (`src-tauri/src/sidecar.rs`). If multiple `sidecar_call` invokes can run concurrently, this can return the wrong result to a caller.
- *Executing untrusted MDX can be unsafe.* The app `evaluate()`s MDX at runtime (`src/lib/mdx.ts`) for both file previews and agent output rendering (`src/components/viewer/MdxViewer.tsx`, `src/routes/ExecutionPage.tsx`). If agent output is considered untrusted, MDX expressions/JSX are a code-execution surface. At minimum, consider a “safe markdown” mode (no expressions) or a stricter allowlist.
- *Stale/incomplete sidecar API typing.* `sidecar/api.ts` defines only a small subset of methods, but the real RPC surface is in `sidecar/index.ts`. This can create a false sense of type safety and increases drift risk.
- *“Validate MDX pipeline” doesn’t match the app pipeline.* `scripts/validate-mdx-pipeline.ts` claims it compiles “through the exact same … pipeline”, but it doesn’t use the same plugins/components/stripping logic as `src/lib/mdx.ts`.
- *Two lockfiles at the repo root.* Both `bun.lock` and `package-lock.json` exist. This is an easy source of “works on my machine” dependency skew.

### Refactors / DRY / pattern scrutiny

- Centralize workspace CRUD and state transitions. Right now, UI-level code repeats `createWorkspace`, `deleteWorkspace`, and “pick folder” flows in multiple components. A single store slice (or a small `src/lib/workspaces.ts`) would reduce repetition and keep behavior consistent.
- Reduce stringly-typed RPC usage. Calls like `sidecarCall("startRun", …)` are everywhere (`src/lib/sidecar.ts`, routes, stores). Consider exporting a single typed client (even a minimal `const SidecarMethods = { … } as const`) so method names and parameter shapes are less error-prone.
- Normalize import style. The codebase mixes relative imports and `@/…` aliases (e.g. `src/routes/SettingsPage.tsx` vs most other files). Standardizing makes refactors/search easier.
- Strengthen error shaping across the boundary. The Rust host currently wraps sidecar errors into strings (`src-tauri/src/sidecar.rs`), and the UI renders a mix of `String(err)`-style messages. Returning structured errors (code + message + details) and mapping them to user-friendly UI would improve debuggability.
- Sidecar `listSkills` only reads top-level `.md/.mdx` files (`sidecar/index.ts`). If you expect nested skill directories, update traversal logic.
