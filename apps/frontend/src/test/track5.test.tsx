import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { FileTreeDto, WorkspaceDto } from "@cloud-ide/shared";
import { parsePreviewPort } from "../editorTabs.js";
import FileExplorer, { flattenVisibleTree } from "../FileExplorer.js";
import QuickOpenModal, { fuzzyMatchScore } from "../QuickOpenModal.js";
import SourceControlPanel from "../SourceControlPanel.js";
import AppsDock, { resolveApiClientUrl } from "../AppsDock.js";
import WorkspaceProvisioningOverlay from "../WorkspaceProvisioningOverlay.js";
import { EditorSkeletonAndRingLoader, ExplorerSkeleton } from "../WorkspaceSkeletons.js";
import AiAssistantPanel from "../AiAssistantPanel.js";
import type { ApiClient } from "../api.js";
import App from "../App.js";
import { clearSessionToken, saveSessionToken } from "../session.js";

vi.mock("@xterm/xterm/css/xterm.css", () => ({}));
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    loadAddon() {}
    open() {}
    write() {}
    onData() { return { dispose() {} }; }
    onResize() { return { dispose() {} }; }
    dispose() {}
  }
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("y-monaco", () => ({ MonacoBinding: class { destroy() {} } }));
vi.mock("y-websocket", () => ({
  WebsocketProvider: class {
    awareness = { on() {}, off() {}, getStates() { return new Map([[1, {}]]); } };
    destroy() {}
  }
}));
vi.mock("@monaco-editor/react", () => ({
  default: (props: { value: string }) => <textarea aria-label="Monaco editor" value={props.value} readOnly />
}));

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

  it("renders accurate language badges and supports Explorer drag-and-drop upload", async () => {
    const onDropFiles = vi.fn();
    const tree: FileTreeDto[] = [
      {
        id: "f-html",
        workspaceId: "w1",
        parentId: null,
        name: "hello.html",
        kind: "file",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        children: []
      },
      {
        id: "f-py",
        workspaceId: "w1",
        parentId: null,
        name: "script.py",
        kind: "file",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        children: []
      }
    ];

    render(
      <FileExplorer
        tree={tree}
        workspaceName="Web Demo"
        activeFileId={null}
        onOpen={vi.fn()}
        onCreate={vi.fn()}
        onRename={vi.fn()}
        onDelete={vi.fn()}
        onDropFiles={onDropFiles}
      />
    );

    const explorer = screen.getByLabelText("File explorer");
    expect(explorer.querySelectorAll(".file-svg-icon").length).toBe(2);

    const droppedFile = new File(["<h1>Hi</h1>"], "index.html", { type: "text/html" });
    fireEvent.drop(explorer, {
      dataTransfer: {
        items: [],
        files: [droppedFile]
      }
    });

    await waitFor(() => {
      expect(onDropFiles).toHaveBeenCalledWith([
        { relativePath: "index.html", content: "<h1>Hi</h1>" }
      ]);
    });
  });

  it("renders SourceControlPanel commit flow and AppsDock tools", async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();

    render(
      <SourceControlPanel
        status={{
          initialized: true,
          branch: "main",
          branches: ["main"],
          files: [{ path: "index.ts", status: "modified" }],
          commits: []
        }}
        loading={false}
        onRefresh={vi.fn()}
        onInit={vi.fn()}
        onCommit={onCommit}
        onBranch={vi.fn()}
        onPush={vi.fn()}
        onPull={vi.fn()}
      />
    );

    await user.type(screen.getByRole("textbox", { name: "Commit message" }), "feat: git ui");
    await user.click(screen.getByRole("button", { name: "Commit (1)" }));
    expect(onCommit).toHaveBeenCalledWith("feat: git ui");

    expect(resolveApiClientUrl("http://localhost:3000/api/users", "ws-1")).toBe(
      "/api/workspaces/ws-1/preview/3000/api/users"
    );

    render(
      <AppsDock
        workspaceId="ws-1"
        token="jwt"
        api={null}
        activeTabName="README.md"
        activeTabContent={"# Hello Studio\n\n```js\nconsole.log(1)\n```"}
        onRefreshTree={vi.fn().mockResolvedValue([])}
        onClose={vi.fn()}
      />
    );

    await user.click(screen.getByRole("tab", { name: "Markdown" }));
    expect(screen.getByText("Hello Studio")).toBeTruthy();
  });

  it("renders WorkspaceProvisioningOverlay 3-step checklist and dark IDE shimmer/ring skeletons", async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn();

    render(
      <>
        <ExplorerSkeleton />
        <EditorSkeletonAndRingLoader />
        <WorkspaceProvisioningOverlay
          open={true}
          ready={true}
          workspaceLabel="Py Starter"
          onComplete={onComplete}
        />
      </>
    );

    expect(screen.getByLabelText("Loading file tree")).toBeTruthy();
    expect(screen.getByRole("status", { name: "Loading workspace" })).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Workspace provisioning" })).toBeTruthy();

    await waitFor(
      () => {
        expect(screen.getByText("All set & ready to go!")).toBeTruthy();
        expect(screen.getByText("Workspace is ready")).toBeTruthy();
        expect(screen.getByText("Sandbox & LSP ready")).toBeTruthy();
        expect(screen.getByText("Environment synced!")).toBeTruthy();
      },
      { timeout: 3000 }
    );

    await user.click(screen.getByRole("button", { name: "Enter Workspace" }));
    expect(onComplete).toHaveBeenCalled();
  });

  it("renders AiAssistantPanel in Build mode with Apply to File and Run in Terminal", async () => {
    const user = userEvent.setup();
    const onApplyEdit = vi.fn();
    const onRunCommand = vi.fn();
    const mockApi = {
      aiChat: vi.fn().mockResolvedValue({
        reply: "Created helper file.",
        proposedEdits: [
          { path: "helper.py", content: "print('hi')\n", summary: "Add print statement" }
        ],
        suggestedCommands: ["python3 helper.py"],
        model: "gemini-2.5-flash",
        provider: "gemini"
      })
    } as unknown as ApiClient;

    render(
      <AiAssistantPanel
        workspaceId="ws-1"
        api={mockApi}
        activeFile={{ path: "main.py", language: "python", content: "print(1)\n" }}
        workspaceFiles={["main.py"]}
        byokOverride={{}}
        onUpdateByok={vi.fn()}
        onApplyEdit={onApplyEdit}
        onRunCommand={onRunCommand}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByText("@main.py")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Build" }));
    await user.type(screen.getByRole("textbox", { name: "Ask AI Assistant" }), "Add helper");
    await user.click(screen.getByRole("button", { name: "Send AI prompt" }));

    expect(await screen.findByText("Created helper file.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Apply to File" }));
    expect(onApplyEdit).toHaveBeenCalledWith({
      path: "helper.py",
      content: "print('hi')\n",
      summary: "Add print statement"
    });

    await user.click(screen.getByRole("button", { name: "Run in Terminal" }));
    expect(onRunCommand).toHaveBeenCalledWith("python3 helper.py");
  });

  it("supports global hotkeys (Cmd+K Command Palette, Cmd+B Sidebar, Cmd+/ Shortcuts) without firing in inputs", async () => {
    saveSessionToken("dev-jwt");
    const ws: WorkspaceDto = {
      id: "507f1f77bcf86cd799439011",
      name: "Hotkeys",
      ownerId: "u1",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z"
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input) => {
        const url = String(input);
        if (url === "/api/workspaces") {
          return new Response(JSON.stringify([ws]), { status: 200 });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      })
    );

    render(<App />);
    await screen.findByLabelText("File explorer");

    // Cmd+B toggles sidebar off and back on
    fireEvent.keyDown(window, { key: "b", metaKey: true });
    expect(screen.queryByLabelText("File explorer")).toBeNull();
    fireEvent.keyDown(window, { key: "b", metaKey: true });
    expect(screen.getByLabelText("File explorer")).toBeTruthy();

    // Cmd+K opens Command Palette with commands
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const searchInput = screen.getByRole("textbox", { name: "Search files by path" });
    expect(searchInput).toBeTruthy();

    // Cmd+/ inside an <input> must NOT open the Shortcuts modal
    fireEvent.keyDown(searchInput, { key: "/", metaKey: true });
    expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).toBeNull();

    // Close Command Palette, then Cmd+/ on window opens Shortcuts modal
    fireEvent.keyDown(searchInput, { key: "Escape" });
    fireEvent.keyDown(window, { key: "/", metaKey: true });
    expect(screen.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeTruthy();

    vi.unstubAllGlobals();
  });

  it("renders OAuth2 buttons, handles ?auth_token= callback, and provides WCAG 2.1 AA landmarks", async () => {
    clearSessionToken();
    render(<App />);
    expect(screen.getByRole("button", { name: /Continue with GitHub/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Continue with Google/ })).toBeTruthy();
    cleanup();

    // Simulate OAuth callback URL with ?auth_token=
    const replaceSpy = vi.spyOn(window.history, "replaceState");
    window.history.pushState({}, "", "/?auth_token=oauth-jwt-123&auth_provider=github");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify([]), { status: 200 }))
    );

    render(<App />);
    expect(await screen.findByText("Skip to Main Editor")).toBeTruthy();
    expect(document.querySelector("main#main-editor")).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Workspace navigation" })).toBeTruthy();
    expect(screen.getByRole("contentinfo")).toBeTruthy();
    expect(replaceSpy).toHaveBeenCalled();

    replaceSpy.mockRestore();
    window.history.pushState({}, "", "/");
    vi.unstubAllGlobals();
  });
});
