import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { FileTreeDto } from "@cloud-ide/shared";
import { parsePreviewPort } from "../editorTabs.js";
import FileExplorer, { flattenVisibleTree } from "../FileExplorer.js";
import QuickOpenModal, { fuzzyMatchScore } from "../QuickOpenModal.js";

function makeFiles(count: number): FileTreeDto[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `file-${i}`,
    workspaceId: "ws-1",
    parentId: null,
    name: `module-${i}.ts`,
    kind: "file",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    children: []
  }));
}

describe("Track 5: Virtualized tree, Quick Open, and Preview port validation", () => {
  it("virtualizes large file trees so only the viewport window + overscan is rendered", () => {
    const files = makeFiles(500);
    expect(flattenVisibleTree(files, new Set()).length).toBe(500);

    render(
      <FileExplorer
        tree={files}
        workspaceName="Large"
        activeFileId={null}
        onOpen={() => {}}
        onCreate={() => {}}
        onRename={() => {}}
        onDelete={() => {}}
      />
    );

    const renderedEntries = screen.getAllByRole("button", { name: /^module-\d+\.ts$/ });
    expect(renderedEntries.length).toBeLessThan(50);
    expect(renderedEntries.length).toBeGreaterThan(10);
  });

  it("fuzzy-filters workspace files and supports keyboard ArrowDown + Enter in QuickOpenModal", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onClose = vi.fn();
    const tree: FileTreeDto[] = [
      {
        id: "dir-src",
        workspaceId: "ws-1",
        parentId: null,
        name: "src",
        kind: "directory",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        children: [
          {
            id: "f-app",
            workspaceId: "ws-1",
            parentId: "dir-src",
            name: "app.tsx",
            kind: "file",
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
            children: []
          },
          {
            id: "f-api",
            workspaceId: "ws-1",
            parentId: "dir-src",
            name: "api.ts",
            kind: "file",
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
            children: []
          }
        ]
      }
    ];

    expect(fuzzyMatchScore("sap", "src/app.tsx")).toBeGreaterThan(0);
    expect(fuzzyMatchScore("zzz", "src/app.tsx")).toBe(-1);

    render(<QuickOpenModal open={true} tree={tree} onClose={onClose} onSelect={onSelect} />);
    const input = screen.getByRole("textbox", { name: "Search files by path" });
    await user.type(input, "src/");
    await user.keyboard("{ArrowDown}{Enter}");

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0]![1]).toBe("src/app.tsx");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("validates preview ports strictly to 3000–9999 and rejects privileged ports", () => {
    expect(parsePreviewPort("5173")).toBe(5173);
    expect(parsePreviewPort("3000")).toBe(3000);
    expect(parsePreviewPort("9999")).toBe(9999);
    expect(parsePreviewPort("80")).toBeNull();
    expect(parsePreviewPort("22")).toBeNull();
    expect(parsePreviewPort("1023")).toBeNull();
    expect(parsePreviewPort("10000")).toBeNull();
    expect(parsePreviewPort("abc")).toBeNull();
  });
});
