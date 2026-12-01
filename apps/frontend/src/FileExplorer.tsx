import { useState, type FormEvent } from "react";
import type { FileTreeDto } from "@cloud-ide/shared";

interface FileExplorerProps {
  tree: FileTreeDto[];
  workspaceName: string;
  activeFileId: string | null;
  onOpen: (node: FileTreeDto, path: string) => void;
  onCreate: (
    parentId: string | null,
    name: string,
    kind: "file" | "directory"
  ) => void;
  onRename: (node: FileTreeDto, path: string, name: string) => void;
  onDelete: (node: FileTreeDto, path: string) => void;
}

interface CreateEntry {
  parentId: string | null;
  kind: "file" | "directory";
}

export default function FileExplorer({
  tree,
  workspaceName,
  activeFileId,
  onOpen,
  onCreate,
  onRename,
  onDelete
}: FileExplorerProps) {
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(tree.filter((node) => node.kind === "directory").map((node) => node.id))
  );
  const [creating, setCreating] = useState<CreateEntry | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);

  function startCreate(parentId: string | null, kind: "file" | "directory") {
    setCreating({ parentId, kind });
    if (parentId) {
      setExpanded((current) => new Set(current).add(parentId));
    }
    setRenaming(null);
  }

  function submitCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const name = String(formData.get("name") ?? "").trim();
    if (!creating || !name) {
      return;
    }
    onCreate(creating.parentId, name, creating.kind);
    setCreating(null);
  }

  function submitRename(
    event: FormEvent<HTMLFormElement>,
    node: FileTreeDto,
    path: string
  ) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const name = String(formData.get("name") ?? "").trim();
    if (!name) {
      return;
    }
    onRename(node, path, name);
    setRenaming(null);
  }

  function renderCreateForm(parentId: string | null, kind: "file" | "directory") {
    if (!creating || creating.parentId !== parentId || creating.kind !== kind) {
      return null;
    }
    return (
      <form className="inline-tree-form" onSubmit={submitCreate}>
        <input
          autoFocus
          name="name"
          aria-label={`New ${kind} name`}
          placeholder={kind === "file" ? "filename.ts" : "folder"}
          required
        />
        <button type="submit" aria-label={`Create ${kind}`}>Add</button>
        <button type="button" aria-label="Cancel creation" onClick={() => setCreating(null)}>×</button>
      </form>
    );
  }

  function renderNodes(nodes: FileTreeDto[], parentPath = "", level = 0) {
    return nodes.map((node) => {
      const path = parentPath ? `${parentPath}/${node.name}` : node.name;
      const isDirectory = node.kind === "directory";
      const isExpanded = expanded.has(node.id);
      return (
        <div className="tree-branch" key={node.id}>
          <div
            className={`tree-row ${activeFileId === node.id ? "selected" : ""}`}
            style={{ paddingLeft: `${12 + level * 14}px` }}
          >
            <button
              className="tree-entry"
              type="button"
              aria-label={node.name}
              aria-expanded={isDirectory ? isExpanded : undefined}
              onClick={() => {
                if (isDirectory) {
                  setExpanded((current) => {
                    const updated = new Set(current);
                    if (updated.has(node.id)) updated.delete(node.id);
                    else updated.add(node.id);
                    return updated;
                  });
                } else {
                  onOpen(node, path);
                }
              }}
            >
              <span className="tree-chevron">{isDirectory ? (isExpanded ? "▾" : "▸") : ""}</span>
              <span className={`file-icon ${isDirectory ? "folder-icon" : ""}`}>
                {isDirectory ? "▰" : "TS"}
              </span>
              <span className="tree-name">{node.name}</span>
            </button>
            <div className="tree-actions">
              {isDirectory && (
                <>
                  <button type="button" aria-label={`New file in ${node.name}`} onClick={() => startCreate(node.id, "file")}>＋</button>
                  <button type="button" aria-label={`New folder in ${node.name}`} onClick={() => startCreate(node.id, "directory")}>▣</button>
                </>
              )}
              <button
                type="button"
                aria-label={`Rename ${node.name}`}
                onClick={() => {
                  setRenaming({ id: node.id, name: node.name });
                  setCreating(null);
                }}
              >
                ✎
              </button>
              <button
                type="button"
                aria-label={`Delete ${node.name}`}
                onClick={() => onDelete(node, path)}
              >
                ×
              </button>
            </div>
          </div>
          {renaming?.id === node.id && (
            <form
              className="inline-tree-form"
              onSubmit={(event) => submitRename(event, node, path)}
            >
              <input
                autoFocus
                name="name"
                aria-label={`Rename ${node.name} to`}
                defaultValue={renaming.name}
                required
              />
              <button type="submit">Save</button>
              <button type="button" aria-label="Cancel rename" onClick={() => setRenaming(null)}>×</button>
            </form>
          )}
          {renderCreateForm(node.id, "file")}
          {renderCreateForm(node.id, "directory")}
          {isDirectory && isExpanded && renderNodes(node.children, path, level + 1)}
        </div>
      );
    });
  }

  return (
    <aside className="explorer" aria-label="File explorer">
      <div className="explorer-heading">
        <span>EXPLORER</span>
        <div className="explorer-create-actions">
          <button type="button" aria-label="New file in workspace" onClick={() => startCreate(null, "file")}>＋</button>
          <button type="button" aria-label="New folder in workspace" onClick={() => startCreate(null, "directory")}>▣</button>
        </div>
      </div>
      <div className="tree-root">⌄ &nbsp; {workspaceName.toUpperCase()}</div>
      {renderCreateForm(null, "file")}
      {renderCreateForm(null, "directory")}
      <div role="tree" aria-label={`${workspaceName} files`}>{renderNodes(tree)}</div>
      {tree.length === 0 && !creating && (
        <div className="explorer-note">This workspace has no files yet.</div>
      )}
    </aside>
  );
}
