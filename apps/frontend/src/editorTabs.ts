import type { FileNodeDto } from "@cloud-ide/shared";

export interface EditorTab extends FileNodeDto {
  path: string;
  content: string;
  savedContent: string;
  editable: boolean;
}

export interface EditorTabsState {
  tabs: EditorTab[];
  activeId: string | null;
}

export type EditorTabsAction =
  | { type: "open"; tab: EditorTab }
  | { type: "select"; id: string }
  | { type: "change"; id: string; content: string }
  | { type: "saved"; id: string; content: string }
  | { type: "rename"; id: string; name: string; path: string }
  | { type: "reconcile"; paths: Map<string, { name: string; path: string }> }
  | { type: "close"; id: string }
  | { type: "remove"; ids: string[] }
  | { type: "reset" };

export const initialEditorTabsState: EditorTabsState = {
  tabs: [],
  activeId: null
};

export function editorTabsReducer(
  state: EditorTabsState,
  action: EditorTabsAction
): EditorTabsState {
  switch (action.type) {
    case "open": {
      const current = state.tabs.find((tab) => tab.id === action.tab.id);
      if (current) {
        return {
          ...state,
          tabs: state.tabs.map((tab) =>
            tab.id === action.tab.id
              ? { ...tab, name: action.tab.name, path: action.tab.path }
              : tab
          ),
          activeId: action.tab.id
        };
      }
      return { tabs: [...state.tabs, action.tab], activeId: action.tab.id };
    }
    case "select":
      return state.tabs.some((tab) => tab.id === action.id)
        ? { ...state, activeId: action.id }
        : state;
    case "change":
      return {
        ...state,
        tabs: state.tabs.map((tab) =>
          tab.id === action.id && tab.editable
            ? { ...tab, content: action.content }
            : tab
        )
      };
    case "saved":
      return {
        ...state,
        tabs: state.tabs.map((tab) =>
          tab.id === action.id ? { ...tab, savedContent: action.content } : tab
        )
      };
    case "rename":
      return {
        ...state,
        tabs: state.tabs.map((tab) =>
          tab.id === action.id
            ? { ...tab, name: action.name, path: action.path }
            : tab
        )
      };
    case "reconcile":
      return {
        ...state,
        tabs: state.tabs.map((tab) => {
          const updated = action.paths.get(tab.id);
          return updated ? { ...tab, ...updated } : tab;
        })
      };
    case "close": {
      const index = state.tabs.findIndex((tab) => tab.id === action.id);
      if (index < 0) {
        return state;
      }
      const tabs = state.tabs.filter((tab) => tab.id !== action.id);
      const activeId =
        state.activeId === action.id
          ? tabs[Math.max(0, index - 1)]?.id ?? tabs[0]?.id ?? null
          : state.activeId;
      return { tabs, activeId };
    }
    case "remove": {
      const removeIds = new Set(action.ids);
      const tabs = state.tabs.filter((tab) => !removeIds.has(tab.id));
      const activeId =
        state.activeId && removeIds.has(state.activeId)
          ? tabs[0]?.id ?? null
          : state.activeId;
      return { tabs, activeId };
    }
    case "reset":
      return initialEditorTabsState;
  }
}

export function isTabDirty(tab: EditorTab): boolean {
  return tab.content !== tab.savedContent;
}

export function detectLanguage(fileName: string): string {
  const extension = fileName.toLowerCase().split(".").pop() ?? "";
  const languages: Record<string, string> = {
    ts: "typescript",
    tsx: "typescript",
    js: "javascript",
    jsx: "javascript",
    py: "python",
    cpp: "cpp",
    cc: "cpp",
    c: "c",
    go: "go",
    json: "json",
    md: "markdown",
    html: "html",
    htm: "html",
    css: "css",
    sh: "shell"
  };
  return languages[extension] ?? "plaintext";
}

export interface FileBadge {
  label: string;
  className: string;
}

export function getFileBadge(fileName: string): FileBadge {
  const extension = fileName.toLowerCase().split(".").pop() ?? "";
  switch (extension) {
    case "html":
    case "htm":
      return { label: "HTML", className: "badge-html" };
    case "css":
    case "scss":
      return { label: "CSS", className: "badge-css" };
    case "js":
    case "mjs":
    case "cjs":
      return { label: "JS", className: "badge-js" };
    case "jsx":
      return { label: "JSX", className: "badge-js" };
    case "ts":
      return { label: "TS", className: "badge-ts" };
    case "tsx":
      return { label: "TSX", className: "badge-ts" };
    case "py":
      return { label: "PY", className: "badge-py" };
    case "cpp":
    case "cc":
    case "cxx":
    case "hpp":
    case "h":
      return { label: "C++", className: "badge-cpp" };
    case "c":
      return { label: "C", className: "badge-cpp" };
    case "json":
      return { label: "{}", className: "badge-json" };
    case "md":
      return { label: "MD", className: "badge-md" };
    case "sh":
    case "bash":
      return { label: "SH", className: "badge-sh" };
    default:
      return { label: "FILE", className: "badge-default" };
  }
}

export function parsePreviewPort(raw: string): number | null {
  if (!/^\d+$/.test(raw.trim())) return null;
  const port = Number.parseInt(raw.trim(), 10);
  return port >= 3000 && port <= 9999 ? port : null;
}
