import { useState, useCallback } from "react";
import { useNavigate } from "react-router";
import { Group, Panel, Separator } from "react-resizable-panels";
import { useAppStore } from "../stores/useAppStore";
import { FileTreePanel } from "../components/authoring/FileTreePanel";
import { MdxViewer } from "../components/viewer/MdxViewer";
import { sidecarCall } from "../lib/sidecar";
import { pickFolder } from "../lib/dialogs";
import {
  Save,
  X,
  FolderOpen,
  Plus,
  Settings,
  Import,
  FileText,
  BookOpen,
  Loader2,
} from "lucide-react";
import type { Workspace, ParsedSkill, ParsedPlaybook } from "../../shared/types/models";

export function AuthoringPage() {
  const openFiles = useAppStore((s) => s.openFiles);
  const activeFileId = useAppStore((s) => s.activeFileId);
  const setActiveFile = useAppStore((s) => s.setActiveFile);
  const closeFile = useAppStore((s) => s.closeFile);
  const updateFileContent = useAppStore((s) => s.updateFileContent);
  const markFileSaved = useAppStore((s) => s.markFileSaved);

  const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId);
  const workspaces = useAppStore((s) => s.workspaces);
  const setActiveWorkspace = useAppStore((s) => s.setActiveWorkspace);
  const addWorkspace = useAppStore((s) => s.addWorkspace);
  const setWorkspaces = useAppStore((s) => s.setWorkspaces);
  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId);
  const rootPath = activeWorkspace?.settings.rootPath ?? "";

  const navigate = useNavigate();

  const [newName, setNewName] = useState("");
  const [newPath, setNewPath] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [savingRoot, setSavingRoot] = useState(false);

  // Import skill/playbook state
  const [showImport, setShowImport] = useState(false);
  const [importContent, setImportContent] = useState("");
  const [importFilename, setImportFilename] = useState("");
  const [importType, setImportType] = useState<"skill" | "playbook">("skill");
  const [importResult, setImportResult] = useState<ParsedSkill | ParsedPlaybook | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importSaving, setImportSaving] = useState(false);
  const [detecting, setDetecting] = useState(false);

  const activeFile = openFiles.find((f) => f.id === activeFileId);

  const handleBrowseFolder = async (onSelect: (path: string) => void) => {
    const selected = await pickFolder("Choose project folder");
    if (selected) onSelect(selected);
  };

  const handleCreateWorkspace = async () => {
    const name = newName.trim();
    if (!name) return;
    setCreating(true);
    setCreateError(null);
    try {
      const ws = await sidecarCall<Workspace>("createWorkspace", {
        name,
        rootPath: newPath.trim(),
      });
      addWorkspace(ws);
      setActiveWorkspace(ws.id);
      setNewName("");
      setNewPath("");
    } catch (err) {
      setCreateError(String(err));
    } finally {
      setCreating(false);
    }
  };

  const handlePickAndSaveRoot = async () => {
    if (!activeWorkspace) return;
    const selected = await pickFolder("Choose project folder");
    if (!selected) return;
    setSavingRoot(true);
    try {
      const updated = await sidecarCall<Workspace>("updateWorkspace", {
        workspaceId: activeWorkspace.id,
        settings: { ...activeWorkspace.settings, rootPath: selected },
      });
      setWorkspaces(workspaces.map((w) => (w.id === updated.id ? updated : w)));
    } catch (err) {
      setImportError(`Failed to update root path: ${err}`);
    } finally {
      setSavingRoot(false);
    }
  };

  const handleDetectFormat = async () => {
    if (!importContent.trim()) return;
    setImportError(null);
    setImportResult(null);
    setDetecting(true);
    try {
      if (importType === "skill") {
        const result = await sidecarCall<ParsedSkill>("parseSkill", {
          id: `import-${Date.now()}`,
          content: importContent,
          filename: importFilename || undefined,
        });
        setImportResult(result);
        if (!importFilename) {
          setImportFilename(result.name.toLowerCase().replace(/\s+/g, "-") + ".md");
        }
      } else {
        const result = await sidecarCall<ParsedPlaybook>("parsePlaybook", {
          id: `import-${Date.now()}`,
          content: importContent,
          filename: importFilename || undefined,
        });
        setImportResult(result);
        if (!importFilename) {
          setImportFilename(result.name.toLowerCase().replace(/\s+/g, "-") + ".md");
        }
      }
    } catch (err) {
      setImportError(String(err));
    } finally {
      setDetecting(false);
    }
  };

  const handleImportSave = async () => {
    if (!rootPath || !importContent.trim() || !importFilename.trim()) return;
    setImportSaving(true);
    setImportError(null);
    try {
      const subdir = importType === "skill" ? "skills" : "playbooks";
      const fullPath = `${rootPath}/${subdir}/${importFilename.trim()}`;
      await sidecarCall("writeFile", { path: fullPath, content: importContent });
      setShowImport(false);
      setImportContent("");
      setImportFilename("");
      setImportResult(null);
    } catch (err) {
      setImportError(String(err));
    } finally {
      setImportSaving(false);
    }
  };

  const handleSave = useCallback(async () => {
    if (!activeFile) return;
    try {
      await sidecarCall("writeFile", {
        path: activeFile.path,
        content: activeFile.content,
      });
      markFileSaved(activeFile.id);
    } catch (err) {
      setImportError(`Failed to save file: ${err}`);
    }
  }, [activeFile, markFileSaved]);

  const resetImport = () => {
    setShowImport(false);
    setImportContent("");
    setImportFilename("");
    setImportResult(null);
    setImportError(null);
  };

  // ── No workspace exists ─────────────────────────────────────────────
  if (workspaces.length === 0) {
    return (
      <div className="absolute inset-0 flex items-center justify-center">
        <div className="w-full max-w-md space-y-6 p-8">
          <div className="text-center">
            <FolderOpen size={48} strokeWidth={1.5} className="mx-auto mb-3 text-[var(--color-accent)]" />
            <h2 className="text-lg font-semibold text-[var(--color-text)]">
              Create your first workspace
            </h2>
            <p className="mt-1 text-sm text-[var(--color-text-muted)]">
              A workspace groups your skills, playbooks, agent runs, and comparisons together.
            </p>
          </div>

          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--color-text-muted)]">
                Workspace Name
              </label>
              <input
                type="text"
                placeholder="My Agent Project"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleCreateWorkspace()}
                autoFocus
                className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-secondary)] px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--color-text-muted)]">
                Project Root Folder
              </label>
              <div className="flex gap-2">
                <div className="flex min-w-0 flex-1 items-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-secondary)] px-3 py-2">
                  <span className={`truncate text-sm ${newPath ? "text-[var(--color-text)]" : "text-[var(--color-text-muted)]"}`}>
                    {newPath || "No folder selected"}
                  </span>
                </div>
                <button
                  onClick={() => handleBrowseFolder(setNewPath)}
                  className="flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-secondary)] px-3 py-2 text-sm text-[var(--color-text-muted)] transition-colors hover:border-[var(--color-accent)] hover:text-[var(--color-text)]"
                >
                  <FolderOpen size={14} />
                  Browse
                </button>
              </div>
              <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                The folder containing your skills, playbooks, and project files. You can set this later.
              </p>
            </div>

            {createError && (
              <p className="text-sm text-[var(--color-error)]">{createError}</p>
            )}

            <button
              onClick={handleCreateWorkspace}
              disabled={!newName.trim() || creating}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--color-accent)] px-4 py-2.5 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
            >
              {creating ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
              {creating ? "Creating..." : "Create Workspace"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── Workspaces exist but none selected ──────────────────────────────
  if (!activeWorkspace) {
    return (
      <div className="absolute inset-0 flex items-center justify-center">
        <div className="w-full max-w-md space-y-4 p-8">
          <h2 className="text-center text-lg font-semibold text-[var(--color-text)]">
            Select a workspace
          </h2>
          <div className="space-y-2">
            {workspaces.map((ws) => (
              <button
                key={ws.id}
                onClick={() => setActiveWorkspace(ws.id)}
                className="flex w-full items-center gap-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-secondary)] px-4 py-3 text-left transition-colors hover:border-[var(--color-accent)]"
              >
                <FolderOpen size={18} className="text-[var(--color-accent)]" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{ws.name}</div>
                  {ws.settings.rootPath && (
                    <div className="text-xs text-[var(--color-text-muted)] truncate">
                      {ws.settings.rootPath}
                    </div>
                  )}
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // ── No root path set ────────────────────────────────────────────────
  if (!rootPath) {
    return (
      <div className="absolute inset-0 flex items-center justify-center">
        <div className="w-full max-w-md space-y-5 p-8">
          <div className="text-center">
            <FolderOpen size={40} strokeWidth={1.5} className="mx-auto mb-3 text-[var(--color-text-muted)]" />
            <h2 className="text-base font-semibold text-[var(--color-text)]">
              Set a root path for &ldquo;{activeWorkspace.name}&rdquo;
            </h2>
            <p className="mt-1 text-sm text-[var(--color-text-muted)]">
              Point this workspace to a folder so you can browse and edit files.
            </p>
          </div>
          <div className="flex gap-3">
            <button
              onClick={handlePickAndSaveRoot}
              disabled={savingRoot}
              className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-[var(--color-accent)] px-4 py-2.5 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
            >
              {savingRoot ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <FolderOpen size={16} />
              )}
              {savingRoot ? "Saving..." : "Choose Folder"}
            </button>
            <button
              onClick={() => navigate("/settings")}
              className="flex items-center gap-1.5 rounded-lg border border-[var(--color-border)] px-4 py-2.5 text-sm text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
            >
              <Settings size={14} />
              Settings
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── Main authoring view ─────────────────────────────────────────────
  return (
    <div className="absolute inset-0 flex flex-col overflow-hidden">
      {/* Tab bar */}
      <div className="flex items-center border-b border-[var(--color-border)]">
        <div className="flex flex-1 overflow-x-auto">
          {openFiles.map((f) => (
            <button
              key={f.id}
              onClick={() => setActiveFile(f.id)}
              className={`group flex items-center gap-1.5 border-r border-[var(--color-border)] px-3 py-1.5 text-xs ${
                f.id === activeFileId
                  ? "bg-[var(--color-bg-primary)] text-[var(--color-text)]"
                  : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
              }`}
            >
              <span className="max-w-32 truncate">
                {f.path.split("/").pop() ?? f.id}
              </span>
              {f.isDirty && (
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--color-accent)]" />
              )}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  closeFile(f.id);
                }}
                className="opacity-0 group-hover:opacity-100"
              >
                <X className="h-3 w-3" />
              </button>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1 px-2">
          {activeFile?.isDirty && (
            <button
              onClick={handleSave}
              className="flex items-center gap-1 px-2 py-1 text-xs text-[var(--color-accent)] hover:opacity-80"
            >
              <Save className="h-3 w-3" /> Save
            </button>
          )}
          <button
            onClick={() => setShowImport(true)}
            className="flex items-center gap-1 px-2 py-1 text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
            title="Import skill or playbook"
          >
            <Import className="h-3 w-3" /> Import
          </button>
        </div>
      </div>

      {/* Import dialog */}
      {showImport && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="w-full max-w-xl rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-secondary)] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--color-border)] px-4 py-3">
              <h3 className="text-sm font-semibold text-[var(--color-text)]">
                Import Skill / Playbook
              </h3>
              <button onClick={resetImport} className="text-[var(--color-text-muted)] hover:text-[var(--color-text)]">
                <X size={16} />
              </button>
            </div>

            <div className="space-y-3 p-4">
              {/* Type selector — segmented control */}
              <div className="inline-flex rounded-lg border border-[var(--color-border)] p-0.5">
                <button
                  onClick={() => setImportType("skill")}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    importType === "skill"
                      ? "bg-[var(--color-accent)] text-white"
                      : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                  }`}
                >
                  <FileText size={12} /> Skill
                </button>
                <button
                  onClick={() => setImportType("playbook")}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    importType === "playbook"
                      ? "bg-[var(--color-accent)] text-white"
                      : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                  }`}
                >
                  <BookOpen size={12} /> Playbook
                </button>
              </div>

              {/* Content input */}
              <textarea
                value={importContent}
                onChange={(e) => setImportContent(e.target.value)}
                placeholder={`Paste your ${importType} content here...\n\nSupported formats: Claude Code (--- frontmatter), OpenClaw (JSON), Charlie Labs (YAML), Custom (markdown)`}
                rows={10}
                className="w-full resize-y rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-primary)] p-3 font-mono text-xs text-[var(--color-text)] outline-none focus:border-[var(--color-accent)]"
              />

              {/* Filename */}
              <input
                type="text"
                value={importFilename}
                onChange={(e) => setImportFilename(e.target.value)}
                placeholder={`${importType === "skill" ? "my-skill" : "my-playbook"}.md`}
                className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-primary)] px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
              />
              <p className="text-[10px] text-[var(--color-text-muted)]">
                Will be saved to: {rootPath}/{importType === "skill" ? "skills" : "playbooks"}/{importFilename || "..."}
              </p>

              {/* Detect + results */}
              <div className="flex items-center gap-2">
                <button
                  onClick={handleDetectFormat}
                  disabled={!importContent.trim() || detecting}
                  className="flex items-center gap-1.5 rounded-lg border border-[var(--color-border)] px-3 py-1.5 text-xs font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] disabled:opacity-50"
                >
                  {detecting && <Loader2 size={12} className="animate-spin" />}
                  {detecting ? "Detecting..." : "Detect Format"}
                </button>
                {importResult && (
                  <span className="flex items-center gap-1.5 text-xs text-[var(--color-success)]">
                    Detected: {importResult && "format" in importResult ? (importResult as ParsedSkill).format : "custom"}
                    {" \u2014 "}{importResult.name}
                  </span>
                )}
              </div>

              {importError && (
                <p className="text-xs text-[var(--color-error)]">{importError}</p>
              )}

              {/* Actions */}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  onClick={resetImport}
                  className="rounded-lg px-4 py-2 text-sm text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                >
                  Cancel
                </button>
                <button
                  onClick={handleImportSave}
                  disabled={!importContent.trim() || !importFilename.trim() || importSaving}
                  className="flex items-center gap-1.5 rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
                >
                  {importSaving && <Loader2 size={14} className="animate-spin" />}
                  {importSaving ? "Saving..." : `Save to ${importType === "skill" ? "skills" : "playbooks"}/`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main area */}
      <Group
        orientation="horizontal"
        className="min-h-0 flex-1"
      >
        {/* File tree */}
        <Panel id="fileTree" defaultSize="20%" minSize="15%" maxSize="35%">
          <FileTreePanel rootPath={rootPath} />
        </Panel>

        <Separator className="w-1.5 cursor-col-resize bg-[var(--color-border)] transition-colors hover:bg-[var(--color-accent)]" />

        {/* Editor */}
        <Panel id="editor" defaultSize="40%" minSize="25%">
          {activeFile ? (
            <div className="flex h-full flex-col">
              <div className="border-b border-[var(--color-border)] px-4 py-2 text-xs font-medium uppercase tracking-wide text-[var(--color-text-muted)]">
                Editor
              </div>
              <textarea
                value={activeFile.content}
                onChange={(e) =>
                  updateFileContent(activeFile.id, e.target.value)
                }
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "s") {
                    e.preventDefault();
                    handleSave();
                  }
                }}
                spellCheck={false}
                className="flex-1 resize-none bg-transparent p-4 font-mono text-sm text-[var(--color-text)] outline-none"
              />
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-[var(--color-text-muted)]">
              <FileText size={32} strokeWidth={1} className="opacity-30" />
              <p className="text-sm">Select a file from the tree to start editing</p>
              <p className="text-xs opacity-60">Or create a new file with the + button</p>
            </div>
          )}
        </Panel>

        <Separator className="w-1.5 cursor-col-resize bg-[var(--color-border)] transition-colors hover:bg-[var(--color-accent)]" />

        {/* Preview */}
        <Panel id="preview" defaultSize="40%" minSize="25%">
          <MdxViewer source={activeFile?.content ?? ""} />
        </Panel>
      </Group>
    </div>
  );
}
