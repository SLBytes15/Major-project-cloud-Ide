import { describe, expect, it } from "vitest";
import type { FileNodeDto } from "@cloud-ide/shared";
import {
  detectLanguage,
  editorTabsReducer,
  getFileBadge,
  initialEditorTabsState,
  isTabDirty,
  type EditorTab
} from "../editorTabs.js";

function makeTab(id: string, editable = true): EditorTab {
  const file: FileNodeDto = {
    id,
    workspaceId: "workspace-1",
    parentId: null,
    name: `${id}.ts`,
    kind: "file",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z"
  };
  return {
    ...file,
    path: file.name,
    content: "const value = 1;",
    savedContent: "const value = 1;",
    editable
  };
}

describe("editor tab state", () => {
  it("opens multiple tabs and switches the active tab without losing edits", () => {
    let state = editorTabsReducer(initialEditorTabsState, {
      type: "open",
      tab: makeTab("one")
    });
    state = editorTabsReducer(state, {
      type: "change",
      id: "one",
      content: "changed"
    });
    state = editorTabsReducer(state, {
      type: "open",
      tab: makeTab("two")
    });
    state = editorTabsReducer(state, { type: "select", id: "one" });

    expect(state.activeId).toBe("one");
    expect(state.tabs).toHaveLength(2);
    expect(state.tabs.find((tab) => tab.id === "one")?.content).toBe("changed");
    expect(isTabDirty(state.tabs[0]!)).toBe(true);
  });

  it("tracks dirty state until the saved content snapshot matches", () => {
    let state = editorTabsReducer(initialEditorTabsState, {
      type: "open",
      tab: makeTab("one")
    });
    state = editorTabsReducer(state, {
      type: "change",
      id: "one",
      content: "new buffer"
    });
    expect(isTabDirty(state.tabs[0]!)).toBe(true);

    state = editorTabsReducer(state, {
      type: "saved",
      id: "one",
      content: "new buffer"
    });
    expect(isTabDirty(state.tabs[0]!)).toBe(false);
  });

  it("does not allow edits to metadata-only read-only files", () => {
    let state = editorTabsReducer(initialEditorTabsState, {
      type: "open",
      tab: makeTab("locked", false)
    });
    state = editorTabsReducer(state, {
      type: "change",
      id: "locked",
      content: "should not change"
    });
    expect(state.tabs[0]?.content).toBe("const value = 1;");
    expect(isTabDirty(state.tabs[0]!)).toBe(false);
  });

  it("selects a remaining tab after closing the active tab", () => {
    let state = editorTabsReducer(initialEditorTabsState, {
      type: "open",
      tab: makeTab("one")
    });
    state = editorTabsReducer(state, {
      type: "open",
      tab: makeTab("two")
    });
    state = editorTabsReducer(state, { type: "close", id: "two" });
    expect(state.activeId).toBe("one");
    expect(state.tabs.map((tab) => tab.id)).toEqual(["one"]);
  });
});

describe("Monaco language selection", () => {
  it.each([
    ["file.ts", "typescript"],
    ["file.tsx", "typescript"],
    ["file.js", "javascript"],
    ["file.jsx", "javascript"],
    ["file.py", "python"],
    ["file.cpp", "cpp"],
    ["file.c", "c"],
    ["file.go", "go"],
    ["file.json", "json"],
    ["file.md", "markdown"],
    ["file.html", "html"],
    ["file.css", "css"],
    ["file.sh", "shell"]
  ])("maps %s to %s", (fileName, language) => {
    expect(detectLanguage(fileName)).toBe(language);
  });

  it.each([
    ["index.html", "HTML", "badge-html"],
    ["styles.css", "CSS", "badge-css"],
    ["app.js", "JS", "badge-js"],
    ["App.jsx", "JSX", "badge-js"],
    ["main.ts", "TS", "badge-ts"],
    ["App.tsx", "TSX", "badge-ts"],
    ["main.py", "PY", "badge-py"],
    ["main.cpp", "C++", "badge-cpp"],
    ["package.json", "{}", "badge-json"],
    ["README.md", "MD", "badge-md"]
  ])("maps %s to file badge %s", (fileName, label, className) => {
    expect(getFileBadge(fileName)).toEqual({ label, className });
  });

  it("falls back to plaintext for unknown extensions", () => {
    expect(detectLanguage("Makefile")).toBe("plaintext");
  });
});
