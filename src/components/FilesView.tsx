import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { openPath } from "@tauri-apps/plugin-opener";
import { dirname, join } from "@tauri-apps/api/path";
import type { FileNode, FilePreview } from "../types/files";
import CodePreview from "./CodePreview";
import { detectLanguage, describeLanguage } from "../lib/syntax";

type FilesViewProps = {
  runtimeId: string;
  runtimePath: string;
  tree?: FileNode;
  loadingPaths?: Record<string, boolean | undefined>;
  errors?: Record<string, string | undefined>;
  preview?: FilePreview;
  previewLoading?: boolean;
  previewError?: string;
  onRefresh: (relativePath: string, options?: { force?: boolean }) => void;
  onPreview: (relativePath: string) => void;
};

type TreeNodeProps = {
  node: FileNode;
  expanded: Set<string>;
  loadingPaths: Record<string, boolean | undefined>;
  errors: Record<string, string | undefined>;
  selectedPath: string | null;
  actionTarget: string | null;
  onToggle: (node: FileNode) => void;
  onSelect: (node: FileNode) => void;
  onShowActions: (path: string) => void;
  onOpenEntry: (path: string) => Promise<void>;
  onRevealEntry: (path: string) => Promise<void>;
  onCopyEntry: (path: string) => Promise<void>;
};

const ICONS: Record<FileNode["type"], string> = {
  directory: "📁",
  file: "📄",
};

function FilesView({
  runtimeId,
  runtimePath,
  tree,
  loadingPaths = {},
  errors = {},
  preview,
  previewLoading = false,
  previewError,
  onRefresh,
  onPreview,
}: FilesViewProps) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(["."]));
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [actionTarget, setActionTarget] = useState<string | null>(null);
  const [ideMode, setIdeMode] = useState(false);

  useEffect(() => {
    setExpanded(new Set(["."]));
    setSelectedPath(null);
    setSearchTerm("");
    setActionTarget(null);
    setIdeMode(false);
  }, [runtimeId]);

  const rootLoading = Boolean(loadingPaths["."]);

  useEffect(() => {
    onRefresh(".", { force: true });
  }, [runtimeId, onRefresh]);

  useEffect(() => {
    const handleClick = () => setActionTarget(null);
    window.addEventListener("click", handleClick);
    return () => window.removeEventListener("click", handleClick);
  }, []);

  const filteredTree = useMemo(() => {
    if (!tree) {
      return undefined;
    }
    const query = searchTerm.trim().toLowerCase();
    if (!query) {
      return tree;
    }
    return filterTree(tree, query);
  }, [tree, searchTerm]);

  const toggleNode = useCallback(
    (node: FileNode) => {
      if (node.relativePath === ".") {
        return;
      }
      setExpanded((prev) => {
        const next = new Set(prev);
        if (next.has(node.relativePath)) {
          next.delete(node.relativePath);
        } else {
          next.add(node.relativePath);
          if (
            node.type === "directory" &&
            (!node.children || node.children.length === 0 || node.truncated)
          ) {
            onRefresh(node.relativePath, { force: true });
          }
        }
        return next;
      });
    },
    [onRefresh],
  );

  const selectNode = useCallback(
    (node: FileNode) => {
      if (node.type === "directory") {
        toggleNode(node);
        return;
      }
      setSelectedPath(node.relativePath);
      setActionTarget(null);
      onPreview(node.relativePath);
    },
    [onPreview, toggleNode],
  );

  const resolveAbsolutePath = useCallback(
    async (relativePath: string | null) => {
      if (!relativePath || relativePath === ".") {
        return runtimePath;
      }
      return join(runtimePath, relativePath);
    },
    [runtimePath],
  );

  const handleOpenEntry = useCallback(
    async (path: string | null) => {
      if (!path) return;
      const absolute = await resolveAbsolutePath(path);
      await openPath(absolute);
      setActionTarget(null);
    },
    [resolveAbsolutePath],
  );

  const handleRevealEntry = useCallback(
    async (path: string | null) => {
      if (!path) return;
      const absolute = await resolveAbsolutePath(path);
      const parent = await dirname(absolute);
      await openPath(parent);
      setActionTarget(null);
    },
    [resolveAbsolutePath],
  );

  const handleCopyEntry = useCallback(
    async (path: string | null) => {
      if (!path) return;
      const absolute = await resolveAbsolutePath(path);
      try {
        await navigator.clipboard.writeText(absolute);
        setActionTarget(null);
      } catch (error) {
        console.error("Failed to copy path", error);
      }
    },
    [resolveAbsolutePath],
  );

  const rootError = errors["."];
  const searchActive = Boolean(searchTerm.trim());
  const previewLanguage = preview ? detectLanguage(preview.relativePath) : null;

  return (
    <div className={`files-view ${ideMode ? "ide-mode" : ""}`}>
      <div className="files-toolbar">
        <input
          type="search"
          value={searchTerm}
          onChange={(event) => setSearchTerm(event.target.value)}
          placeholder="Search files"
          aria-label="Search files"
        />
        <button
          type="button"
          aria-label="Refresh file tree"
          onClick={() => onRefresh(".", { force: true })}
          disabled={rootLoading}
        >
          Refresh tree
        </button>
        <button
          type="button"
          className="ghost-button ide-toggle"
          aria-pressed={ideMode}
          onClick={() => setIdeMode((value) => !value)}
        >
          {ideMode ? "Exit IDE Mode" : "IDE Mode"}
        </button>
      </div>
      <div className="files-body">
        <div className="file-tree-pane">
          {rootError && <p className="files-status error">{rootError}</p>}
          {rootLoading && <p className="files-status">Loading files…</p>}
          {!rootLoading && !filteredTree && (
            <p className="files-status empty">
              {searchActive ? "No files match this search." : "No files available."}
            </p>
          )}
          {filteredTree && (
            <ul className="file-tree">
              <TreeNode
                node={filteredTree}
                expanded={expanded}
                loadingPaths={loadingPaths}
                errors={errors}
                selectedPath={selectedPath}
                actionTarget={actionTarget}
                onToggle={toggleNode}
                onSelect={selectNode}
                onShowActions={setActionTarget}
                onOpenEntry={(path) => handleOpenEntry(path)}
                onRevealEntry={(path) => handleRevealEntry(path)}
                onCopyEntry={(path) => handleCopyEntry(path)}
              />
            </ul>
          )}
        </div>
        <div className={`preview-pane ${ideMode ? "expanded" : ""}`}>
          <div className="preview-header">
            <div className="preview-path" title={selectedPath ?? "No file selected"}>
              {selectedPath ?? "No file selected"}
            </div>
            <span className="preview-mode-label">{ideMode ? "IDE mode" : "Compact mode"}</span>
          </div>
          <div className="preview-toolbar">
            <button type="button" onClick={() => handleOpenEntry(selectedPath)} disabled={!selectedPath}>
              Open externally
            </button>
            <button type="button" onClick={() => handleRevealEntry(selectedPath)} disabled={!selectedPath}>
              Reveal in Finder
            </button>
            <button type="button" onClick={() => handleCopyEntry(selectedPath)} disabled={!selectedPath}>
              Copy path
            </button>
            <button
              type="button"
              aria-label="Refresh file preview"
              onClick={() => selectedPath && onPreview(selectedPath)}
              disabled={!selectedPath || previewLoading}
            >
              Refresh preview
            </button>
          </div>
          <div className="preview-body">
            {previewLoading && <p className="files-status">Loading preview…</p>}
            {!previewLoading && previewError && (
              <p className="files-status error">{previewError}</p>
            )}
            {!previewLoading && !preview && !previewError && (
              <p className="files-status empty">Select a file to preview its contents.</p>
            )}
            {!previewLoading && preview && !previewError && (
              <>
                <div className="preview-meta">
                  <span>{preview.relativePath}</span>
                  {previewLanguage && (
                    <span className="preview-meta-badge preview-language-badge">
                      {describeLanguage(previewLanguage)}
                    </span>
                  )}
                  {preview.truncated && <span className="preview-meta-badge">Truncated</span>}
                </div>
                {preview.truncated && (
                  <p className="files-status warning">
                    Showing first 64 KB. Open externally for the full file.
                  </p>
                )}
                <CodePreview
                  content={preview.content}
                  language={previewLanguage ?? "plaintext"}
                />
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function TreeNode({
  node,
  expanded,
  loadingPaths,
  errors,
  selectedPath,
  actionTarget,
  onToggle,
  onSelect,
  onShowActions,
  onOpenEntry,
  onRevealEntry,
  onCopyEntry,
}: TreeNodeProps) {
  const isDirectory = node.type === "directory";
  const isExpanded = isDirectory ? expanded.has(node.relativePath) || node.relativePath === "." : false;
  const isSelected = selectedPath === node.relativePath;
  const isLoading = Boolean(loadingPaths[node.relativePath]);
  const nodeError = errors[node.relativePath];
  const hasChildren = Boolean(node.children && node.children.length > 0);
  const showChildren = isDirectory && isExpanded && (hasChildren || isLoading);

  const handleRowClick = () => {
    if (isDirectory) {
      onToggle(node);
    } else {
      onSelect(node);
    }
  };

  const handleActionsToggle = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    onShowActions(actionTarget === node.relativePath ? null : node.relativePath);
  };

  const handleAction =
    (action: (path: string) => Promise<void>) =>
    async (event: MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      await action(node.relativePath);
    };

  return (
    <li>
      <div
        className={`file-node-row ${isSelected ? "selected" : ""}`}
        role="button"
        tabIndex={0}
        onClick={handleRowClick}
        onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            handleRowClick();
          }
        }}
        aria-expanded={isDirectory ? isExpanded : undefined}
        aria-label={isDirectory ? `Toggle ${node.name}` : `Select ${node.name}`}
      >
        <span className="file-node-icon">{ICONS[node.type]}</span>
        <span className="file-node-name">{node.name}</span>
        {node.truncated && <span className="file-node-badge">200+ entries</span>}
        {isLoading && <span className="file-node-badge">Loading…</span>}
        {nodeError && <span className="file-node-badge error">Error</span>}
        <button
          type="button"
          className="file-node-actions"
          aria-label={`Actions for ${node.name}`}
          onClick={handleActionsToggle}
        >
          ⋯
        </button>
        {actionTarget === node.relativePath && (
          <div
            className="file-node-menu"
            onClick={(event) => event.stopPropagation()}
            role="menu"
          >
            <button type="button" onClick={handleAction(onOpenEntry)}>
              Open
            </button>
            <button type="button" onClick={handleAction(onRevealEntry)}>
              Reveal
            </button>
            <button type="button" onClick={handleAction(onCopyEntry)}>
              Copy path
            </button>
          </div>
        )}
      </div>
      {nodeError && <p className="file-node-error">{nodeError}</p>}
      {showChildren && (
        <ul className="file-node-children">
          {isLoading && <li className="files-status">Loading…</li>}
          {!isLoading && node.children && node.children.length === 0 && (
            <li className="files-status empty">No entries.</li>
          )}
          {!isLoading &&
            node.children?.map((child) => (
              <TreeNode
                key={child.relativePath}
                node={child}
                expanded={expanded}
                loadingPaths={loadingPaths}
                errors={errors}
                selectedPath={selectedPath}
                actionTarget={actionTarget}
                onToggle={onToggle}
                onSelect={onSelect}
                onShowActions={onShowActions}
                onOpenEntry={onOpenEntry}
                onRevealEntry={onRevealEntry}
                onCopyEntry={onCopyEntry}
              />
            ))}
        </ul>
      )}
    </li>
  );
}

function filterTree(node: FileNode, query: string): FileNode | undefined {
  const nameMatches = node.name.toLowerCase().includes(query);
  if (!node.children || node.children.length === 0) {
    return nameMatches ? node : undefined;
  }
  const filteredChildren = node.children
    .map((child) => filterTree(child, query))
    .filter((child): child is FileNode => Boolean(child));

  if (nameMatches || filteredChildren.length > 0) {
    return {
      ...node,
      children: filteredChildren,
    };
  }
  return undefined;
}

export default FilesView;
