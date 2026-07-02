# Agent Workbench

A desktop app for configuring, running, comparing, and reviewing AI agent runs
across model providers — local and cloud. Point it at a provider, give it a
prompt (and optionally skills, tools, and input files), and get a streamed,
traced, metered run whose output renders as rich MDX (charts, tables, diagrams)
that you can rate, label, export, re-run, or continue.

## Features

- **Multiple providers** — Anthropic API, OpenAI, Ollama, LM Studio, and the
  local `claude` CLI (runs on a Claude Max subscription instead of API tokens).
  Models are discovered dynamically per provider.
- **Claude CLI integration** — effort control (`--effort`), Claude-in-Chrome
  (`--chrome`), pinned sessions, and the workbench's MCP servers forwarded via
  `--mcp-config`, so CLI runs get the same tool surface as API runs.
- **MCP tools** — built-in in-process servers (fetch, filesystem, awareness),
  a bundled Playwright browser server, and any stdio MCP servers you configure
  per workspace. Toggle servers per run.
- **Skills & playbooks** — markdown/MDX skill files (Claude-Code-style
  frontmatter supported) injected into runs to shape output format; agents
  respond with MDX components (`<AgentChart>`, `<DataTable>`, `<MetricGrid>`, …)
  that render live in the app.
- **Guardian** — a safety monitor that evaluates tool calls with rules and an
  optional LLM quorum; risky actions can be flagged, blocked, or escalated to
  you for approval mid-run.
- **Runs that stay useful** — streamed output with a live working indicator,
  full tool trace, token/cost/time metrics, labels, tags, quality ratings, and
  a gallery of past runs. Continue any finished run with follow-up messages —
  including runs from previous app sessions.
- **Input files & in-place edits** — stage files or folders into a run
  workspace; review the agent's changes as diffs and merge back selectively.
- **Comparison** — diff outputs and compare metrics across runs side by side.
- **Export** — save rendered output as self-contained HTML, or save generated
  files back to your workspace.
- **Theming** — the UI chrome re-skins from VSCode color-theme JSONs (built-in:
  Workbench Indigo, Atom One, Slack Aubergine), which also drive code-block
  syntax highlighting.

## Architecture

```
┌─────────────────────────────┐
│  React + Vite + Tailwind    │  src/
│  (run config, execution,    │
│   gallery, comparison, …)   │
└──────────────┬──────────────┘
               │ Tauri IPC
┌──────────────┴──────────────┐
│  Tauri shell (Rust)         │  src-tauri/
│  window, secrets vault,     │
│  sidecar process manager    │
└──────────────┬──────────────┘
               │ JSON-RPC over stdio
┌──────────────┴──────────────┐
│  Bun sidecar                │  sidecar/
│  provider adapters, runner, │
│  MCP client, guardian,      │
│  skills parser, storage     │
└─────────────────────────────┘
```

Shared TypeScript types live in `shared/types/`. Run history is persisted to
`~/.agent-workbench/`.

## Getting started

Prerequisites:

- [Bun](https://bun.sh) (runtime for the sidecar and package manager)
- [Rust](https://rustup.rs) (Tauri shell)
- Node.js (spawns the Playwright MCP server — Playwright can't run under bun)
- Google Chrome (browser automation uses the system Chrome channel)
- Optional: the [`claude` CLI](https://claude.com/code) for the Claude CLI
  provider, plus its Chrome extension for Claude-in-Chrome

```bash
bun install
bun run tauri:dev     # desktop app (spawns vite + the sidecar)
bun run dev           # frontend only, in a browser
```

Tests and checks:

```bash
cd sidecar && bun test    # sidecar unit tests
bunx vitest run           # frontend tests
bun run lint              # eslint
bunx tsc -b               # frontend typecheck
```

## Building for distribution

macOS:

```bash
bun run tauri:build:mac
cp -R "src-tauri/target/release/bundle/macos/Agent Workbench.app" /Applications/
```

This compiles the sidecar to a standalone binary and stages the Playwright MCP
packages into the app bundle (`Resources/node_modules`) so browser tooling
works outside the repo. The build is ad-hoc signed — first launch may need
right-click → Open.

Windows uses the shared config (`bun run tauri:build`), which bundles
`sidecar.exe` per `src-tauri/tauri.bundle.conf.json`.

## Notes

- **Secrets** — API keys live in the app's encrypted vault (managed by the
  Tauri shell), selected per run; they're never written into run configs.
- **Claude CLI runs** — tool permissions are auto-accepted
  (`--permission-mode bypassPermissions`) so runs never stall on a prompt.
  MCP servers you toggle in the run config replace the CLI's personal
  `~/.claude` server config for that run (`--strict-mcp-config`).
- **Continuation** — API-provider runs replay their persisted conversation;
  Claude CLI runs resume the CLI session pinned to the run id. Runs saved
  before continuation support can only be re-run, not continued.
