import { useEffect, useMemo, useState } from "react";
import type { FileTreeDto } from "@cloud-ide/shared";

export interface QuickOpenItem {
  node: FileTreeDto;
  path: string;
}

export interface CommandPaletteItem {
  id: string;
  label: string;
  shortcut?: string;
  action: () => void;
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
  commands?: CommandPaletteItem[];
  onClose: () => void;
  onSelect: (node: FileTreeDto, path: string) => void;
}

type PaletteEntry =
  | { kind: "file"; item: QuickOpenItem; score: number }
  | { kind: "command"; command: CommandPaletteItem; score: number };

export default function QuickOpenModal({
  open,
  tree,
  commands = [],
  onClose,
  onSelect
}: QuickOpenModalProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const allFiles = useMemo(() => flattenAllFiles(tree), [tree]);
  const matches = useMemo<PaletteEntry[]>(() => {
    const fileMatches: PaletteEntry[] = allFiles
      .map((item) => ({ kind: "file" as const, item, score: fuzzyMatchScore(query, item.path) }))
      .filter((entry) => entry.score >= 0);
    const commandMatches: PaletteEntry[] = commands
      .map((command) => ({ kind: "command" as const, command, score: fuzzyMatchScore(query, command.label) }))
      .filter((entry) => entry.score >= 0);

    return [...commandMatches, ...fileMatches]
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        const aLabel = a.kind === "file" ? a.item.path : a.command.label;
        const bLabel = b.kind === "file" ? b.item.path : b.command.label;
        return aLabel.localeCompare(bLabel);
      })
      .slice(0, 50);
  }, [allFiles, commands, query]);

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
          placeholder="Search files or run a command (Esc to close)..."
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
              if (chosen.kind === "file") {
                onSelect(chosen.item.node, chosen.item.path);
              } else {
                chosen.command.action();
              }
              onClose();
            }
          }}
        />
        <div className="quick-open-list" role="listbox" aria-label="Matching files">
          {matches.length === 0 ? (
            <div className="modal-hint">No matching files or commands found.</div>
          ) : (
            matches.map((entry, idx) =>
              entry.kind === "file" ? (
                <button
                  key={entry.item.node.id}
                  type="button"
                  role="option"
                  aria-selected={idx === activeIndex}
                  className={`quick-open-item ${idx === activeIndex ? "selected" : ""}`}
                  onClick={() => {
                    onSelect(entry.item.node, entry.item.path);
                    onClose();
                  }}
                >
                  <span className="quick-open-name">{entry.item.node.name}</span>
                  <span className="quick-open-path">{entry.item.path}</span>
                </button>
              ) : (
                <button
                  key={entry.command.id}
                  type="button"
                  role="option"
                  aria-selected={idx === activeIndex}
                  className={`quick-open-item ${idx === activeIndex ? "selected" : ""}`}
                  onClick={() => {
                    entry.command.action();
                    onClose();
                  }}
                >
                  <span className="quick-open-name">{entry.command.label}</span>
                  {entry.command.shortcut && (
                    <kbd className="command-badge">{entry.command.shortcut}</kbd>
                  )}
                </button>
              )
            )
          )}
        </div>
      </div>
    </div>
  );
}
