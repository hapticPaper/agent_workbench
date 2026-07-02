/**
 * Export a compiled MDX component as a standalone HTML string.
 *
 * Renders the component into an offscreen container, waits for interactive
 * widgets (Recharts, @projectstorm diagrams) to paint their SVG, then
 * serializes the DOM plus all same-origin stylesheets into a single-file
 * HTML document that can be opened directly in a browser.
 *
 * Interactive behaviors that require JS (hover tooltips, draggable diagram
 * nodes) do NOT survive the export — the output is a static snapshot.
 *
 * The caller is responsible for writing the returned string to disk
 * (typically via a Tauri save dialog).
 */

import { createRoot, type Root } from "react-dom/client";
import * as React from "react";
import { ThemeProvider } from "./theme/ThemeProvider";

const MOUNT_WAIT_FRAMES = 3;
const MOUNT_WAIT_MS = 350;

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function collectStyles(): string {
  const parts: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const rules = sheet.cssRules;
      if (!rules) continue;
      for (const rule of Array.from(rules)) {
        parts.push(rule.cssText);
      }
    } catch {
      // Cross-origin sheet — skip
    }
  }
  return parts.join("\n");
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function sanitizeFilename(name: string): string {
  const trimmed = name.trim().replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "");
  return trimmed || "agent-workbench-output";
}

export interface ExportOptions {
  /** Display title in the `<title>` tag and `<h1>` header of the export. */
  title: string;
  /** Optional subtitle line (e.g. model + timestamp). */
  subtitle?: string;
}

/**
 * Render the given MDX component into an offscreen container, wait for it
 * to paint, then return a standalone HTML document string.
 */
export async function renderRenderedHtml(
  Component: React.ComponentType,
  options: ExportOptions,
): Promise<string> {
  const host = document.createElement("div");
  host.style.position = "absolute";
  host.style.left = "-99999px";
  host.style.top = "0";
  host.style.width = "960px";
  // Match the live rendered container so prose styles target correctly.
  host.className = "mdx-prose";
  document.body.appendChild(host);

  let root: Root | null = null;
  try {
    root = createRoot(host);
    // Wrap in ThemeProvider so MDX components that use useTheme()
    // (notably CodeBlock via Shiki) can render. The provider applies
    // the user's currently-active theme to the offscreen tree, so
    // exported code blocks match what's on screen.
    root.render(
      React.createElement(ThemeProvider, null, React.createElement(Component)),
    );

    // Give async widgets (Recharts measures then renders, diagrams layout
    // after mount) time to paint.
    for (let i = 0; i < MOUNT_WAIT_FRAMES; i++) await nextFrame();
    await sleep(MOUNT_WAIT_MS);

    const bodyHtml = host.innerHTML;
    const css = collectStyles();
    return renderStandaloneDoc({
      title: options.title,
      subtitle: options.subtitle,
      bodyHtml,
      css,
    });
  } finally {
    if (root) root.unmount();
    host.remove();
  }
}

function renderStandaloneDoc(args: {
  title: string;
  subtitle?: string;
  bodyHtml: string;
  css: string;
}): string {
  const { title, subtitle, bodyHtml, css } = args;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
${css}
/* Standalone-export overrides — exported HTML reads as a webpage,
 * so use --content-* tokens (white-default) not --ui-* chrome. */
html, body {
  height: auto;
  overflow: auto;
  background: var(--content-bg, #ffffff);
}
body {
  padding: 2rem;
  display: flex;
  justify-content: center;
}
.export-wrap {
  max-width: 960px;
  width: 100%;
}
.export-header {
  margin-bottom: 1.5rem;
  padding-bottom: 1rem;
  border-bottom: 1px solid var(--content-rule, #d0d7de);
}
.export-header h1 {
  margin: 0 0 0.25rem 0;
  font-size: 1.25rem;
  font-weight: 600;
  color: var(--content-fg, #1f2328);
}
.export-header p {
  margin: 0;
  font-size: 0.8rem;
  color: var(--content-fg-muted, #6e7781);
}
</style>
</head>
<body>
<div class="export-wrap">
  <header class="export-header">
    <h1>${escapeHtml(title)}</h1>
    ${subtitle ? `<p>${escapeHtml(subtitle)}</p>` : ""}
  </header>
  <div class="mdx-prose">
    ${bodyHtml}
  </div>
</div>
</body>
</html>`;
}
