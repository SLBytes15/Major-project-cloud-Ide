import { useEffect, useMemo, useState } from "react";
import type { FileTreeDto } from "@cloud-ide/shared";

export interface QuickOpenItem {
  node: FileTreeDto;
  path: string;
}

export function flattenAllFiles(nodes: FileTreeDto[], parentPath = ""): QuickOpenItem[] {
  const items: QuickOpenItem[] = [];
  for (const node of nodes) {
    const path = parentPath ? `${parentPath}/${node.name}` : node.name;
    if (node.kind === "file") {
      items.push({ node, path });
    } else {
      items.push(...flattenAllFiles(node.children, path));
    }
  }
  return items;
}

export function fuzzyMatchScore(query: string, target: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const t = target.toLowerCase();
  if (t.includes(q)) return 100 - t.indexOf(q);

  let qi = 0;
  let score = 0;
  for (let ti = 0; ti < t.length && qi < q.length; ti += 1) {
    if (t[ti] === q[qi]) {
      score += 1;
      qi += 1;
    }
  }
  return qi === q.length ? score : -1;
}

interface QuickOpenModalProps {
  open: boolean;
  tree: FileTreeDto[];
  onClose: () => void;
  onSelect: (node: FileTreeDto, path: string) => void;
}

export default function QuickOpenModal({
  open,
  tree,
  onClose,
  onSelect
}: QuickOpenModalProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const allFiles = useMemo(() => flattenAllFiles(tree), [tree]);
  const matches = useMemo(() => {
    const scored = allFiles
      .map((item) => ({ item, score: fuzzyMatchScore(query, item.path) }))
      .filter((entry) => entry.score >= 0)
      .sort((a, b) => b.score - a.score || a.item.path.localeCompare(b.item.path));
    return scored.slice(0, 50).map((entry) => entry.item);
  }, [allFiles, query]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Quick open file">
      <div className="modal-card quick-open-card">
        <input
          autoFocus
          type="text"
          className="quick-open-input"
          aria-label="Search files by path"
          placeholder="Type a filename or path (Esc to close)..."
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              onClose();
            } else if (event.key === "ArrowDown") {
              event.preventDefault();
              setActiveIndex((i) => Math.min(Math.max(0, matches.length - 1), i + 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setActiveIndex((i) => Math.max(0, i - 1));
            } else if (event.key === "Enter" && matches[activeIndex]) {
              event.preventDefault();
              const chosen = matches[activeIndex]!;
              onSelect(chosen.node, chosen.path);
              onClose();
            }
          }}
        />
        <div className="quick-open-list" role="listbox" aria-label="Matching files">
          {matches.length === 0 ? (
            <div className="modal-hint">No matching files found.</div>
          ) : (
            matches.map((item, idx) => (
              <button
                key={item.node.id}
                type="button"
                role="option"
                aria-selected={idx === activeIndex}
                className={`quick-open-item ${idx === activeIndex ? "selected" : ""}`}
                onClick={() => {
                  onSelect(item.node, item.path);
                  onClose();
                }}
              >
                <span className="quick-open-name">{item.node.name}</span>
                <span className="quick-open-path">{item.path}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
