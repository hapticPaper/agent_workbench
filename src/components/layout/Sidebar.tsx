import { useState, useRef, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { NavLink } from "react-router";
import {
  Pen,
  Play,
  Terminal,
  GitCompareArrows,
  Layers,
  Settings,
  Plus,
  FolderOpen,
  Trash2,
} from "lucide-react";
import { useAppStore } from "../../stores/useAppStore";
import { sidecarCall } from "../../lib/sidecar";
import { pickFolder } from "../../lib/dialogs";
import type { Workspace } from "../../../shared/types/models";

const navItems = [
  { to: "/", icon: Pen, label: "Author" },
  { to: "/run", icon: Play, label: "Run" },
  { to: "/execution", icon: Terminal, label: "Execution" },
  { to: "/compare", icon: GitCompareArrows, label: "Compare" },
  { to: "/gallery", icon: Layers, label: "Gallery" },
  { to: "/settings", icon: Settings, label: "Settings" },
];

export function Sidebar() {
  const workspaces = useAppStore((s) => s.workspaces);
  const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId);
  const setActiveWorkspace = useAppStore((s) => s.setActiveWorkspace);
  const addWorkspace = useAppStore((s) => s.addWorkspace);
  const removeWorkspace = useAppStore((s) => s.removeWorkspace);

  const showWorkspaceMenu = useAppStore((s) => s.showWorkspaceMenu);
  const setShowWorkspaceMenu = useAppStore((s) => s.setShowWorkspaceMenu);

  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId);

  const [menuOpen, setMenuOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPath, setNewPath] = useState("");
  const [wsError, setWsError] = useState<string | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [menuPos, setMenuPos] = useState({ top: 0, left: 0 });

  const openMenu = useCallback(() => {
    if (btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect();
      setMenuPos({ top: rect.top, left: rect.right + 8 });
    }
    setMenuOpen(true);
  }, []);

  // Open menu when triggered from other components via store
  useEffect(() => {
    if (showWorkspaceMenu && !menuOpen) {
      openMenu();
      setCreating(true);
      setShowWorkspaceMenu(false);
    }
  }, [showWorkspaceMenu, menuOpen, openMenu, setShowWorkspaceMenu]);

  // Close menu on outside click
  useEffect(() => {
    if (!menuOpen) return;
    function handleClick(e: MouseEvent) {
      if (
        menuRef.current && !menuRef.current.contains(e.target as Node) &&
        btnRef.current && !btnRef.current.contains(e.target as Node)
      ) {
        setMenuOpen(false);
        setCreating(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [menuOpen]);

  // Focus input when creating
  useEffect(() => {
    if (creating) inputRef.current?.focus();
  }, [creating]);

  async function handleCreate() {
    const name = newName.trim();
    if (!name) return;
    try {
      const ws = await sidecarCall<Workspace>("createWorkspace", {
        name,
        rootPath: newPath.trim(),
      });
      addWorkspace(ws);
      setActiveWorkspace(ws.id);
      setNewName("");
      setNewPath("");
      setCreating(false);
      setMenuOpen(false);
    } catch (err) {
      setWsError(`Failed to create workspace: ${err}`);
    }
  }

  async function handleDelete(id: string) {
    try {
      await sidecarCall("deleteWorkspace", { workspaceId: id });
      removeWorkspace(id);
    } catch (err) {
      setWsError(`Failed to delete workspace: ${err}`);
    }
  }

  return (
    <aside className="flex h-full w-14 flex-col items-center border-r border-[var(--color-border)] bg-[var(--color-bg-secondary)] py-3">
      {/* Workspace selector */}
      <div className="mb-4">
        <button
          ref={btnRef}
          onClick={() => menuOpen ? setMenuOpen(false) : openMenu()}
          className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--color-accent)] text-xs font-bold text-white transition-opacity hover:opacity-90"
          title={activeWorkspace?.name ?? "Select workspace"}
        >
          {activeWorkspace ? activeWorkspace.name.slice(0, 2).toUpperCase() : "AW"}
        </button>

        {menuOpen && createPortal(
          <div
            ref={menuRef}
            className="fixed z-50 w-64 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-secondary)] shadow-xl"
            style={{ top: menuPos.top, left: menuPos.left }}
          >
            <div className="border-b border-[var(--color-border)] px-3 py-2 text-xs font-medium uppercase tracking-wide text-[var(--color-text-muted)]">
              Workspaces
            </div>

            {wsError && (
              <div className="px-3 py-1.5 text-[10px] text-[var(--color-error)]">
                {wsError}
              </div>
            )}

            <div className="max-h-48 overflow-y-auto">
              {workspaces.length === 0 && !creating && (
                <div className="px-3 py-4 text-center text-xs text-[var(--color-text-muted)]">
                  No workspaces yet. Create one to get started.
                </div>
              )}
              {workspaces.map((ws) => (
                <div
                  key={ws.id}
                  className={`group flex items-center gap-2 px-3 py-2 text-sm cursor-pointer transition-colors ${
                    ws.id === activeWorkspaceId
                      ? "bg-[var(--color-bg-hover)] text-[var(--color-accent)]"
                      : "text-[var(--color-text)] hover:bg-[var(--color-bg-hover)]"
                  }`}
                  onClick={() => {
                    setActiveWorkspace(ws.id);
                    setMenuOpen(false);
                  }}
                >
                  <FolderOpen size={14} className="shrink-0" />
                  <span className="flex-1 truncate">{ws.name}</span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDelete(ws.id);
                    }}
                    className="opacity-0 group-hover:opacity-100 text-[var(--color-text-muted)] hover:text-red-400"
                    title="Delete workspace"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>

            {creating ? (
              <div className="border-t border-[var(--color-border)] p-3">
                <input
                  ref={inputRef}
                  type="text"
                  placeholder="Workspace name"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleCreate();
                    if (e.key === "Escape") setCreating(false);
                  }}
                  className="mb-2 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-primary)] px-2 py-1 text-sm text-[var(--color-text)] outline-none focus:border-[var(--color-accent)]"
                />
                <button
                  onClick={async () => {
                    const selected = await pickFolder("Choose project folder");
                    if (selected) setNewPath(selected);
                  }}
                  className="mb-2 flex w-full items-center gap-1.5 rounded border border-[var(--color-border)] bg-[var(--color-bg-primary)] px-2 py-1 text-sm text-[var(--color-text-muted)] transition-colors hover:border-[var(--color-accent)] hover:text-[var(--color-text)]"
                >
                  <FolderOpen size={12} />
                  {newPath ? (
                    <span className="truncate text-[var(--color-text)]">{newPath.split("/").pop()}</span>
                  ) : (
                    <span>Choose folder (optional)</span>
                  )}
                </button>
                <div className="flex gap-2">
                  <button
                    onClick={handleCreate}
                    className="flex-1 rounded bg-[var(--color-accent)] px-2 py-1 text-xs font-medium text-white hover:opacity-90"
                  >
                    Create
                  </button>
                  <button
                    onClick={() => setCreating(false)}
                    className="flex-1 rounded border border-[var(--color-border)] px-2 py-1 text-xs text-[var(--color-text-muted)] hover:bg-[var(--color-bg-hover)]"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                onClick={() => setCreating(true)}
                className="flex w-full items-center gap-2 border-t border-[var(--color-border)] px-3 py-2 text-sm text-[var(--color-text-muted)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text)]"
              >
                <Plus size={14} />
                New Workspace
              </button>
            )}
          </div>,
          document.body,
        )}
      </div>

      <nav className="flex flex-1 flex-col gap-1">
        {navItems.map(({ to, icon: Icon, label }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              `flex h-10 w-10 items-center justify-center rounded-lg transition-colors ${
                isActive
                  ? "bg-[var(--color-bg-hover)] text-[var(--color-accent)]"
                  : "text-[var(--color-text-muted)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text-secondary)]"
              }`
            }
            title={label}
            end={to === "/"}
          >
            <Icon size={18} />
          </NavLink>
        ))}
      </nav>
    </aside>
  );
}
