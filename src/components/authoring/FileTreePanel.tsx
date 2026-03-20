import { useState, useEffect, useRef } from "react";
import { sidecarCall } from "../../lib/sidecar";
import { useAppStore } from "../../stores/useAppStore";
import {
  Folder,
  FolderOpen,
  FileText,
  ChevronRight,
  ChevronDown,
  RefreshCw,
  FilePlus,
  FolderPlus,
  BookOpen,
} from "lucide-react";

interface FileTreeNode {
  name: string;
  path: string;
  type: "file" | "directory";
  children?: FileTreeNode[];
}

interface EmbeddedSkill {
  id: string;
  name: string;
  path: string;
  content: string;
}

interface FileTreePanelProps {
  rootPath: string;
}

export function FileTreePanel({ rootPath }: FileTreePanelProps) {
  const [tree, setTree] = useState<FileTreeNode[]>([]);
  const [embeddedSkills, setEmbeddedSkills] = useState<EmbeddedSkill[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState<"file" | "folder" | null>(null);
  const [newName, setNewName] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const setFileTree = useAppStore((s) => s.setFileTree);
  const inputRef = useRef<HTMLInputElement>(null);

  const loadTree = async () => {
    if (!rootPath) return;
    setLoading(true);
    try {
      const nodes = await sidecarCall<FileTreeNode[]>("getFileTree", {
        path: rootPath,
      });
      setTree(nodes);
      setFileTree(nodes);
    } catch (err) {
      setCreateError(`Failed to load file tree: ${err}`);
    } finally {
      setLoading(false);
    }
  };

  // Load embedded (default) skills — these are part of the application, not on disk
  useEffect(() => {
    sidecarCall<{ id: string; name: string; path: string; relativePath: string; content: string }[]>(
      "listSkills", { rootPath: undefined }
    ).then((skills) => {
      setEmbeddedSkills(
        skills
          .filter((s) => s.path.startsWith("embedded://"))
          .map((s) => ({ id: s.id, name: s.name, path: s.path, content: s.content }))
      );
    }).catch(() => {});
  }, []);

  useEffect(() => {
    loadTree();
  }, [rootPath]);

  useEffect(() => {
    if (creating) inputRef.current?.focus();
  }, [creating]);

  const handleCreate = async () => {
    const name = newName.trim();
    if (!name) return;
    setCreateError(null);
    const fullPath = `${rootPath}/${name}`;
    try {
      if (creating === "file") {
        await sidecarCall("createFile", { path: fullPath });
      } else {
        await sidecarCall("createDirectory", { path: fullPath });
      }
      setCreating(null);
      setNewName("");
      await loadTree();
    } catch (err) {
      setCreateError(String(err));
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-[var(--color-border)] px-3 py-2">
        <span className="text-xs font-medium uppercase tracking-wide text-[var(--color-text-muted)]">
          Files
        </span>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => {
              setCreating("file");
              setNewName("");
              setCreateError(null);
            }}
            className="text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
            title="New file"
          >
            <FilePlus className="h-3 w-3" />
          </button>
          <button
            onClick={() => {
              setCreating("folder");
              setNewName("");
              setCreateError(null);
            }}
            className="text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
            title="New folder"
          >
            <FolderPlus className="h-3 w-3" />
          </button>
          <button
            onClick={loadTree}
            disabled={loading}
            className="text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
            title="Refresh"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Inline create form */}
      {creating && (
        <div className="border-b border-[var(--color-border)] px-3 py-2">
          <div className="flex items-center gap-1.5">
            {creating === "file" ? (
              <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-muted)]" />
            ) : (
              <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent)]" />
            )}
            <input
              ref={inputRef}
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleCreate();
                if (e.key === "Escape") {
                  setCreating(null);
                  setNewName("");
                }
              }}
              placeholder={creating === "file" ? "filename.md" : "folder-name"}
              className="flex-1 rounded border border-[var(--color-border)] bg-[var(--color-bg-primary)] px-2 py-0.5 text-xs outline-none focus:border-[var(--color-accent)]"
            />
          </div>
          {createError && (
            <p className="mt-1 text-[10px] text-[var(--color-error)]">{createError}</p>
          )}
        </div>
      )}

      <div className="flex-1 overflow-auto py-1">
        {/* Default skills — always visible, part of the application */}
        {embeddedSkills.length > 0 && (
          <DefaultSkillsSection skills={embeddedSkills} />
        )}

        {tree.length === 0 ? (
          <div className="flex flex-col items-center gap-1.5 p-4 text-center">
            {loading ? (
              <p className="text-xs text-[var(--color-text-muted)]">Loading files...</p>
            ) : (
              <>
                <FileText size={20} strokeWidth={1} className="text-[var(--color-text-muted)] opacity-40" />
                <p className="text-xs text-[var(--color-text-muted)]">This folder is empty</p>
                <p className="text-[10px] text-[var(--color-text-muted)] opacity-60">
                  Use the + buttons above to create files or folders
                </p>
              </>
            )}
          </div>
        ) : (
          tree.map((node) => (
            <TreeNode
              key={node.path}
              node={node}
              rootPath={rootPath}
              depth={0}
              onRefresh={loadTree}
              onError={setCreateError}
            />
          ))
        )}
      </div>
    </div>
  );
}

function DefaultSkillsSection({ skills }: { skills: EmbeddedSkill[] }) {
  const [expanded, setExpanded] = useState(true);
  const openFile = useAppStore((s) => s.openFile);
  const activeFileId = useAppStore((s) => s.activeFileId);

  const handleOpen = (skill: EmbeddedSkill) => {
    openFile({
      id: `embedded://${skill.id}`,
      path: skill.path,
      content: skill.content,
      isDirty: false,
    });
  };

  return (
    <div className="border-b border-[var(--color-border)]">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-xs hover:bg-[var(--color-bg-primary)]"
      >
        {expanded ? (
          <ChevronDown className="h-3 w-3 shrink-0 text-[var(--color-text-muted)]" />
        ) : (
          <ChevronRight className="h-3 w-3 shrink-0 text-[var(--color-text-muted)]" />
        )}
        <BookOpen className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent)]" />
        <span className="text-xs font-medium text-[var(--color-text-muted)]">Default Skills</span>
      </button>
      {expanded && skills.map((skill) => {
        const isActive = activeFileId === `embedded://${skill.id}`;
        return (
          <button
            key={skill.id}
            onClick={() => handleOpen(skill)}
            style={{ paddingLeft: 24 }}
            className={`flex w-full items-center gap-1.5 py-1 pr-3 text-left text-xs hover:bg-[var(--color-bg-primary)] ${
              isActive ? "bg-[var(--color-accent)]/10 text-[var(--color-accent)]" : "text-[var(--color-text)]"
            }`}
          >
            <span className="w-3" />
            <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-muted)]" />
            <span className="truncate">{skill.name}</span>
          </button>
        );
      })}
    </div>
  );
}

function TreeNode({
  node,
  rootPath,
  depth,
  onRefresh,
  onError,
}: {
  node: FileTreeNode;
  rootPath: string;
  depth: number;
  onRefresh: () => void;
  onError: (msg: string) => void;
}) {
  const [expanded, setExpanded] = useState(depth === 0);
  const [creating, setCreating] = useState<"file" | "folder" | null>(null);
  const [newName, setNewName] = useState("");
  const openFile = useAppStore((s) => s.openFile);
  const activeFileId = useAppStore((s) => s.activeFileId);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (creating) inputRef.current?.focus();
  }, [creating]);

  const handleClick = async () => {
    if (node.type === "directory") {
      setExpanded(!expanded);
      return;
    }

    try {
      const fullPath = `${rootPath}/${node.path}`;
      const result = await sidecarCall<{ content: string }>("readFile", {
        path: fullPath,
      });
      openFile({
        id: node.path,
        path: fullPath,
        content: result.content,
        isDirty: false,
      });
    } catch (err) {
      onError(`Failed to open file: ${err}`);
    }
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    if (node.type !== "directory") return;
    e.preventDefault();
    setExpanded(true);
    // Simple: toggle between file/folder creation
    setCreating((prev) => (prev ? null : "file"));
  };

  const handleCreate = async (type: "file" | "folder") => {
    const name = newName.trim();
    if (!name) return;
    const fullPath = `${rootPath}/${node.path}/${name}`;
    try {
      if (type === "file") {
        await sidecarCall("createFile", { path: fullPath });
      } else {
        await sidecarCall("createDirectory", { path: fullPath });
      }
      setCreating(null);
      setNewName("");
      onRefresh();
    } catch (err) {
      onError(`Failed to create: ${err}`);
    }
  };

  const isActive = activeFileId === node.path;
  const paddingLeft = 8 + depth * 16;

  return (
    <>
      <button
        onClick={handleClick}
        onContextMenu={handleContextMenu}
        style={{ paddingLeft }}
        className={`flex w-full items-center gap-1.5 py-1 pr-3 text-left text-xs hover:bg-[var(--color-bg-primary)] ${
          isActive ? "bg-[var(--color-accent)]/10 text-[var(--color-accent)]" : "text-[var(--color-text)]"
        }`}
      >
        {node.type === "directory" ? (
          <>
            {expanded ? (
              <ChevronDown className="h-3 w-3 shrink-0 text-[var(--color-text-muted)]" />
            ) : (
              <ChevronRight className="h-3 w-3 shrink-0 text-[var(--color-text-muted)]" />
            )}
            {expanded ? (
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent)]" />
            ) : (
              <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent)]" />
            )}
          </>
        ) : (
          <>
            <span className="w-3" />
            <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-muted)]" />
          </>
        )}
        <span className="truncate">{node.name}</span>
      </button>

      {/* Inline creation inside a directory */}
      {node.type === "directory" && expanded && creating && (
        <div
          className="flex items-center gap-1 py-1 pr-3"
          style={{ paddingLeft: paddingLeft + 16 }}
        >
          {/* Toggle buttons for file/folder */}
          <button
            onClick={() => setCreating("file")}
            className={`shrink-0 rounded p-0.5 ${creating === "file" ? "text-[var(--color-accent)]" : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"}`}
            title="New file"
          >
            <FileText className="h-3 w-3" />
          </button>
          <button
            onClick={() => setCreating("folder")}
            className={`shrink-0 rounded p-0.5 ${creating === "folder" ? "text-[var(--color-accent)]" : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"}`}
            title="New folder"
          >
            <Folder className="h-3 w-3" />
          </button>
          <input
            ref={inputRef}
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleCreate(creating);
              if (e.key === "Escape") {
                setCreating(null);
                setNewName("");
              }
            }}
            placeholder={creating === "file" ? "filename.md" : "folder-name"}
            className="flex-1 rounded border border-[var(--color-border)] bg-[var(--color-bg-primary)] px-2 py-0.5 text-xs outline-none focus:border-[var(--color-accent)]"
          />
        </div>
      )}

      {node.type === "directory" && expanded && node.children && (
        <>
          {node.children.map((child) => (
            <TreeNode
              key={child.path}
              node={child}
              rootPath={rootPath}
              depth={depth + 1}
              onRefresh={onRefresh}
              onError={onError}
            />
          ))}
        </>
      )}
    </>
  );
}
