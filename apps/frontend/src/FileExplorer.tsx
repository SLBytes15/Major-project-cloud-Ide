import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from "react";
import type { FileTreeDto } from "@cloud-ide/shared";
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  FilePlus,
  FolderPlus,
  Pencil,
  RefreshCw,
  Trash2
} from "lucide-react";
import FileIcon from "./FileIcon";

export const TREE_ROW_HEIGHT = 27;
const TREE_OVERSCAN = 6;

export interface FlatTreeRow {
  node: FileTreeDto;
  path: string;
  level: number;
}

export function flattenVisibleTree(
  nodes: FileTreeDto[],
  expanded: Set<string>,
  parentPath = "",
  level = 0
): FlatTreeRow[] {
  const rows: FlatTreeRow[] = [];
  for (const node of nodes) {
    const path = parentPath ? `${parentPath}/${node.name}` : node.name;
    rows.push({ node, path, level });
    if (node.kind === "directory" && expanded.has(node.id)) {
      rows.push(...flattenVisibleTree(node.children, expanded, path, level + 1));
    }
  }
  return rows;
}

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
  onRefresh?: () => void;
  onDropFiles?: (files: Array<{ relativePath: string; content: string }>) => void | Promise<void>;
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
  onDelete,
  onRefresh,
  onDropFiles
}: FileExplorerProps) {
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(tree.filter((node) => node.kind === "directory").map((node) => node.id))
  );
  const [creating, setCreating] = useState<CreateEntry | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(480);
  const [isDragOver, setIsDragOver] = useState(false);
  const dragDepthRef = useRef(0);
  const containerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const height = entries[0]?.contentRect.height;
      if (height && height > 0) setViewportHeight(height);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const visibleRows = useMemo(
    () => flattenVisibleTree(tree, expanded),
    [tree, expanded]
  );

  const visibleCount = Math.max(1, Math.ceil(viewportHeight / TREE_ROW_HEIGHT));
  const startIndex = Math.max(0, Math.floor(scrollTop / TREE_ROW_HEIGHT) - TREE_OVERSCAN);
  const endIndex = Math.min(visibleRows.length, startIndex + visibleCount + TREE_OVERSCAN * 2);
  const windowedRows = visibleRows.slice(startIndex, endIndex);
  const topSpacer = startIndex * TREE_ROW_HEIGHT;
  const bottomSpacer = Math.max(0, (visibleRows.length - endIndex) * TREE_ROW_HEIGHT);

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

  async function handleDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragOver(false);
    if (!onDropFiles) return;

    const dropped = await extractDroppedFiles(event.dataTransfer);
    if (dropped.length > 0) {
      await onDropFiles(dropped);
    }
  }

  return (
    <aside
      ref={containerRef}
      className={`explorer ${isDragOver ? "drag-over" : ""}`}
      aria-label="File explorer"
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      onDragEnter={(event) => {
        event.preventDefault();
        dragDepthRef.current += 1;
        setIsDragOver(true);
      }}
      onDragOver={(event) => {
        event.preventDefault();
        if (event.dataTransfer) {
          event.dataTransfer.dropEffect = "copy";
        }
      }}
      onDragLeave={(event) => {
        event.preventDefault();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) {
          setIsDragOver(false);
        }
      }}
      onDrop={(event) => void handleDrop(event)}
    >
      <div className="explorer-heading">
        <span>EXPLORER</span>
        <div className="explorer-create-actions">
          <button type="button" aria-label="New file in workspace" title="New File" onClick={() => startCreate(null, "file")}>
            <FilePlus size={14} strokeWidth={1.8} />
          </button>
          <button type="button" aria-label="New folder in workspace" title="New Folder" onClick={() => startCreate(null, "directory")}>
            <FolderPlus size={14} strokeWidth={1.8} />
          </button>
          {onRefresh && (
            <button type="button" aria-label="Refresh explorer" title="Refresh Explorer" onClick={onRefresh}>
              <RefreshCw size={13} strokeWidth={1.8} />
            </button>
          )}
          <button type="button" aria-label="Collapse all folders" title="Collapse All" onClick={() => setExpanded(new Set())}>
            <ChevronsDownUp size={14} strokeWidth={1.8} />
          </button>
        </div>
      </div>
      {isDragOver && (
        <div className="explorer-drop-hint" role="status">
          Drop files or folders to upload
        </div>
      )}
      <div className="tree-root">⌄ &nbsp; {workspaceName.toUpperCase()}</div>
      {renderCreateForm(null, "file")}
      {renderCreateForm(null, "directory")}
      <div
        role="tree"
        aria-label={`${workspaceName} files`}
        style={{ paddingTop: `${topSpacer}px`, paddingBottom: `${bottomSpacer}px` }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          const entries = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>("button.tree-entry")
          );
          if (entries.length === 0) return;
          const currentIndex = entries.indexOf(document.activeElement as HTMLButtonElement);
          if (event.key === "ArrowDown") {
            event.preventDefault();
            const next = entries[Math.min(entries.length - 1, currentIndex + 1)] ?? entries[0];
            next?.focus();
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            const prev = entries[Math.max(0, currentIndex - 1)] ?? entries[entries.length - 1];
            prev?.focus();
          }
        }}
      >
        {windowedRows.map(({ node, path, level }) => {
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
                  <span className="tree-chevron">
                    {isDirectory ? (
                      isExpanded ? <ChevronDown size={13} strokeWidth={2} /> : <ChevronRight size={13} strokeWidth={2} />
                    ) : null}
                  </span>
                  <FileIcon name={node.name} isDirectory={isDirectory} isExpanded={isExpanded} />
                  <span className="tree-name">{node.name}</span>
                </button>
                <div className="tree-actions">
                  {isDirectory && (
                    <>
                      <button type="button" aria-label={`New file in ${node.name}`} title="New File" onClick={() => startCreate(node.id, "file")}>
                        <FilePlus size={12} strokeWidth={1.8} />
                      </button>
                      <button type="button" aria-label={`New folder in ${node.name}`} title="New Folder" onClick={() => startCreate(node.id, "directory")}>
                        <FolderPlus size={12} strokeWidth={1.8} />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    aria-label={`Rename ${node.name}`}
                    title="Rename"
                    onClick={() => {
                      setRenaming({ id: node.id, name: node.name });
                      setCreating(null);
                    }}
                  >
                    <Pencil size={12} strokeWidth={1.8} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${node.name}`}
                    title="Delete"
                    onClick={() => onDelete(node, path)}
                  >
                    <Trash2 size={12} strokeWidth={1.8} />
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
            </div>
          );
        })}
      </div>
      {tree.length === 0 && !creating && (
        <div className="explorer-note">This workspace has no files yet.</div>
      )}
    </aside>
  );
}

interface DroppedWebkitEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (success: (file: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (success: (entries: DroppedWebkitEntry[]) => void, error?: (err: unknown) => void) => void;
  };
}

const MAX_DROPPED_FILE_BYTES = 1024 * 1024;

async function extractDroppedFiles(
  dataTransfer: DataTransfer | null
): Promise<Array<{ relativePath: string; content: string }>> {
  if (!dataTransfer) return [];
  const results: Array<{ relativePath: string; content: string }> = [];

  const items = Array.from(dataTransfer.items ?? []);
  const entries = items
    .map((item) =>
      typeof item.webkitGetAsEntry === "function"
        ? (item.webkitGetAsEntry() as unknown as DroppedWebkitEntry | null)
        : null
    )
    .filter((entry): entry is DroppedWebkitEntry => entry !== null);

  if (entries.length > 0) {
    for (const entry of entries) {
      await readEntryRecursively(entry, "", results);
    }
    return results;
  }

  for (const file of Array.from(dataTransfer.files ?? [])) {
    if (file.size <= MAX_DROPPED_FILE_BYTES) {
      results.push({
        relativePath: file.name,
        content: await readFileText(file)
      });
    }
  }
  return results;
}

async function readEntryRecursively(
  entry: DroppedWebkitEntry,
  prefix: string,
  results: Array<{ relativePath: string; content: string }>
): Promise<void> {
  const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
  if (entry.isFile && entry.file) {
    const file = await new Promise<File>((resolve, reject) => {
      entry.file!(resolve, reject);
    });
    if (file.size <= MAX_DROPPED_FILE_BYTES) {
      results.push({
        relativePath,
        content: await readFileText(file)
      });
    }
    return;
  }
  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    const readBatch = (): Promise<DroppedWebkitEntry[]> =>
      new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    let batch = await readBatch();
    while (batch.length > 0) {
      for (const child of batch) {
        await readEntryRecursively(child, relativePath, results);
      }
      batch = await readBatch();
    }
  }
}

async function readFileText(file: File): Promise<string> {
  if (typeof file.text === "function") {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}
