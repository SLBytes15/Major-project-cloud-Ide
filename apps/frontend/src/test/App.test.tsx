import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FileNodeDto, FileTreeDto, WorkspaceDto } from "@cloud-ide/shared";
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
    onData() {
      return { dispose() {} };
    }
    onResize() {
      return { dispose() {} };
    }
    dispose() {}
  }
}));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit() {}
  }
}));
vi.mock("y-monaco", () => ({
  MonacoBinding: class {
    destroy() {}
  }
}));
vi.mock("y-websocket", () => ({
  WebsocketProvider: class {
    awareness = {
      on() {},
      off() {},
      getStates() {
        return new Map([[1, {}]]);
      }
    };
    destroy() {}
  }
}));

vi.mock("@monaco-editor/react", () => ({
  default: (props: {
    value: string;
    onChange?: (value: string) => void;
    options?: { readOnly?: boolean };
  }) => (
    <textarea
      aria-label="Monaco editor"
      readOnly={props.options?.readOnly ?? false}
      value={props.value}
      onChange={(event) => props.onChange?.(event.currentTarget.value)}
    />
  )
}));

const workspace: WorkspaceDto = {
  id: "workspace-1",
  name: "Demo",
  ownerId: "dev-user",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z"
};

const existingFile: FileNodeDto = {
  id: "file-existing",
  workspaceId: workspace.id,
  parentId: null,
  name: "existing.ts",
  kind: "file",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z"
};

const createdFile: FileNodeDto = {
  id: "file-new",
  workspaceId: workspace.id,
  parentId: null,
  name: "new.ts",
  kind: "file",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z"
};

function asTreeNode(node: FileNodeDto): FileTreeDto {
  return { ...node, children: [] };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

describe("Cloud IDE workspace shell", () => {
  const fetchMock = vi.fn<typeof fetch>();
  let tree: FileTreeDto[];

  beforeEach(() => {
    fetchMock.mockReset();
    tree = [asTreeNode(existingFile)];
    vi.stubGlobal("fetch", fetchMock);
    saveSessionToken("dev-signed-jwt");
    vi.spyOn(window, "confirm").mockReturnValue(false);

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/workspaces" && method === "GET") {
        return jsonResponse([workspace]);
      }
      if (url === `/api/workspaces/${workspace.id}/files` && method === "GET") {
        return jsonResponse(tree);
      }
      if (url === `/api/workspaces/${workspace.id}/files/existing.ts` && method === "GET") {
        return jsonResponse({
          path: "existing.ts",
          content: "export const x = 1;",
          encoding: "utf8",
          sizeBytes: 19,
          isBinary: false,
          tooLarge: false
        });
      }
      if (url === `/api/workspaces/${workspace.id}/files` && method === "POST") {
        tree = [...tree, asTreeNode(createdFile)];
        return jsonResponse(createdFile, 201);
      }
      if (url === `/api/workspaces/${workspace.id}/files/new.ts` && method === "PUT") {
        return jsonResponse({ id: createdFile.id, content: "const value = 2;" });
      }
      return jsonResponse({ error: { message: "Unexpected test request" } }, 500);
    });
  });

  it("loads persisted file content as editable, creates a tab, and saves dirty changes", async () => {
    const user = userEvent.setup();
    render(<App />);

    const fileButton = await screen.findByRole("button", { name: "existing.ts" });
    await user.click(fileButton);
    const editor = await screen.findByRole("textbox", { name: "Monaco editor" }) as HTMLTextAreaElement;
    expect(editor.readOnly).toBe(false);
    expect(editor.value).toBe("export const x = 1;");

    await user.click(screen.getByRole("button", { name: "New file in workspace" }));
    await user.type(screen.getByRole("textbox", { name: "New file name" }), "new.ts");
    await user.click(screen.getByRole("button", { name: "Create file" }));

    const newTab = await screen.findByRole("tab", { name: /new\.ts/ });
    expect(newTab.getAttribute("aria-selected")).toBe("true");
    const editable = screen.getByRole("textbox", { name: "Monaco editor" }) as HTMLTextAreaElement;
    expect(editable.readOnly).toBe(false);
    await user.type(editable, "const value = 2;");
    expect(screen.getByRole("tab", { name: /new\.ts\*/ })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Close new.ts" }));
    expect(window.confirm).toHaveBeenCalledWith(
      'Close "new.ts" and discard unsaved changes?'
    );
    expect(screen.getByRole("tab", { name: /new\.ts\*/ })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/workspaces/${workspace.id}/files/new.ts`,
        expect.objectContaining({
          method: "PUT",
          body: JSON.stringify({ content: "const value = 2;" })
        })
      );
    });
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "new.ts" })).toBeTruthy();
    });
  });

  it("lists workspaces and supports workspace creation", async () => {
    const user = userEvent.setup();
    const secondWorkspace: WorkspaceDto = {
      ...workspace,
      id: "workspace-2",
      name: "Second"
    };
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/workspaces" && method === "GET") {
        return jsonResponse([workspace]);
      }
      if (url === "/api/workspaces" && method === "POST") {
        return jsonResponse(secondWorkspace, 201);
      }
      if (url.endsWith("/files") && method === "GET") return jsonResponse([]);
      return jsonResponse({ error: { message: "Unexpected test request" } }, 500);
    });

    render(<App />);
    const selector = await screen.findByRole("combobox", { name: "Workspace" }) as HTMLSelectElement;
    expect(selector.value).toBe(workspace.id);

    await user.click(screen.getByRole("button", { name: "+ New workspace" }));
    await user.type(screen.getByRole("textbox", { name: "New workspace name" }), "Second");
    await user.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect((screen.getByRole("combobox", { name: "Workspace" }) as HTMLSelectElement).value)
        .toBe(secondWorkspace.id);
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/workspaces",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ name: "Second" })
      })
    );
  });

  it("streams live output when clicking Run on a runnable file", async () => {
    const user = userEvent.setup();
    const sentMessages: string[] = [];
    const socketBox: { current: MockWebSocket | null } = { current: null };

    class MockWebSocket {
      static OPEN = 1;
      readyState = 1;
      onopen: (() => void) | null = null;
      onmessage: ((event: { data: string }) => void) | null = null;
      onclose: (() => void) | null = null;
      constructor() {
        socketBox.current = this;
        queueMicrotask(() => this.onopen?.());
      }
      send(data: string) {
        sentMessages.push(data);
      }
      close() {}
    }
    vi.stubGlobal("WebSocket", MockWebSocket);

    const pyFile: FileNodeDto = {
      ...createdFile,
      id: "file-py",
      name: "main.py"
    };
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/workspaces" && method === "GET") {
        return jsonResponse([workspace]);
      }
      if (url === `/api/workspaces/${workspace.id}/files` && method === "GET") {
        return jsonResponse(tree);
      }
      if (url === `/api/workspaces/${workspace.id}/files/existing.ts` && method === "GET") {
        return jsonResponse({
          path: "existing.ts",
          content: "export const x = 1;",
          encoding: "utf8",
          sizeBytes: 19,
          isBinary: false,
          tooLarge: false
        });
      }
      if (url === `/api/workspaces/${workspace.id}/files` && method === "POST") {
        tree = [...tree, asTreeNode(pyFile)];
        return jsonResponse(pyFile, 201);
      }
      if (url === `/api/workspaces/${workspace.id}/files/main.py` && method === "PUT") {
        return jsonResponse({ id: pyFile.id, content: 'print("ok")' });
      }
      return jsonResponse({ error: { message: "Unexpected test request" } }, 500);
    });

    render(<App />);
    await screen.findByRole("button", { name: "existing.ts" });
    await user.click(screen.getByRole("button", { name: "New file in workspace" }));
    await user.type(screen.getByRole("textbox", { name: "New file name" }), "main.py");
    await user.click(screen.getByRole("button", { name: "Create file" }));

    const runButton = await screen.findByRole("button", { name: "Run" });
    await waitFor(() => expect((runButton as HTMLButtonElement).disabled).toBe(false));
    await user.click(runButton);

    await waitFor(() => {
      expect(sentMessages.some((raw) => JSON.parse(raw).type === "exec:start")).toBe(true);
    });

    socketBox.current?.onmessage?.({
      data: JSON.stringify({ type: "exec:stdout", executionId: "e1", data: "hello from python\n" })
    });
    socketBox.current?.onmessage?.({
      data: JSON.stringify({
        type: "exec:exit",
        executionId: "e1",
        exitCode: 0,
        durationMs: 12,
        timedOut: false,
        oomKilled: false
      })
    });

    expect(await screen.findByText(/hello from python/)).toBeTruthy();
    expect(await screen.findByText(/Process exited with code 0 in 12ms/)).toBeTruthy();

    const collabBtn = screen.getByRole("button", { name: "Collaborate" });
    await user.click(collabBtn);
    expect(await screen.findByRole("button", { name: /Live Sync \(1\)/ })).toBeTruthy();

    vi.unstubAllGlobals();
  });

  it("supports Sign In screen and Share modal collaborator invite", async () => {
    const user = userEvent.setup();
    clearSessionToken();

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/auth/login" && method === "POST") {
        return jsonResponse({
          token: "signed-in-jwt",
          user: { id: "u1", email: "owner@example.com", name: "Owner" }
        });
      }
      if (url === "/api/workspaces" && method === "GET") {
        return jsonResponse([{ ...workspace, role: "owner", collaborators: [] }]);
      }
      if (url === `/api/workspaces/${workspace.id}/files` && method === "GET") {
        return jsonResponse(tree);
      }
      if (url === `/api/workspaces/${workspace.id}/collaborators` && method === "POST") {
        return jsonResponse({
          ...workspace,
          role: "owner",
          collaborators: [{ userId: "u2", email: "peer@example.com", role: "viewer" }]
        });
      }
      return jsonResponse({ error: { message: "Unexpected test request" } }, 500);
    });

    render(<App />);
    await user.type(screen.getByLabelText("Email"), "owner@example.com");
    await user.type(screen.getByLabelText("Password"), "password123");
    await user.click(screen.getByRole("button", { name: "Sign In" }));

    await screen.findByRole("button", { name: "Share" });
    await user.click(screen.getByRole("button", { name: "Share" }));
    await user.type(screen.getByRole("textbox", { name: "Collaborator email" }), "peer@example.com");
    await user.selectOptions(screen.getByRole("combobox", { name: "Collaborator role" }), "viewer");
    await user.click(screen.getByRole("button", { name: "Invite" }));

    const dialog = screen.getByRole("dialog", { name: "Share workspace" });
    expect(await within(dialog).findByText("peer@example.com (viewer)")).toBeTruthy();
  });

  it("supports Template Gallery workspace creation and renders live Sandbox Telemetry Bar", async () => {
    const user = userEvent.setup();
    const sockets: MockWebSocket[] = [];

    class MockWebSocket {
      static OPEN = 1;
      readyState = 1;
      url: string;
      onopen: (() => void) | null = null;
      onmessage: ((event: { data: string }) => void) | null = null;
      onclose: (() => void) | null = null;
      constructor(url: string) {
        this.url = url;
        sockets.push(this);
        queueMicrotask(() => this.onopen?.());
      }
      send() {}
      close() {}
    }
    vi.stubGlobal("WebSocket", MockWebSocket);

    const pyWorkspace: WorkspaceDto = {
      ...workspace,
      id: "507f1f77bcf86cd799439022",
      name: "Py Starter"
    };
    const pyEntry: FileNodeDto = {
      ...createdFile,
      id: "file-py-main",
      workspaceId: pyWorkspace.id,
      name: "main.py"
    };

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "/api/workspaces/templates" && method === "GET") {
        return jsonResponse([
          {
            id: "blank",
            name: "Blank Workspace",
            language: "markdown",
            description: "Minimal workspace",
            defaultEntryFile: "README.md",
            files: [{ path: "README.md", content: "# Hi" }]
          },
          {
            id: "python-starter",
            name: "Python 3 Starter",
            language: "python",
            description: "Python demo",
            defaultEntryFile: "main.py",
            files: [{ path: "main.py", content: "print(1)" }]
          }
        ]);
      }
      if (url === "/api/workspaces" && method === "GET") {
        return jsonResponse([workspace]);
      }
      if (url === "/api/workspaces" && method === "POST") {
        return jsonResponse(pyWorkspace, 201);
      }
      if (url === `/api/workspaces/${pyWorkspace.id}/files` && method === "GET") {
        return jsonResponse([asTreeNode(pyEntry)]);
      }
      if (url === `/api/workspaces/${pyWorkspace.id}/files/main.py` && method === "GET") {
        return jsonResponse({
          path: "main.py",
          content: "print(1)",
          encoding: "utf8",
          sizeBytes: 8,
          isBinary: false,
          tooLarge: false
        });
      }
      if (url.endsWith("/files") && method === "GET") return jsonResponse([]);
      return jsonResponse({ error: { message: "Unexpected test request" } }, 500);
    });

    render(<App />);
    await screen.findByRole("button", { name: "+ New workspace" });
    await user.click(screen.getByRole("button", { name: "+ New workspace" }));

    const pyCard = await screen.findByRole("button", { name: /Python 3 Starter/ });
    await user.click(pyCard);
    await user.type(screen.getByRole("textbox", { name: "New workspace name" }), "Py Starter");
    await user.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/workspaces",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ name: "Py Starter", templateId: "python-starter" })
        })
      );
    });

    expect(await screen.findByRole("tab", { name: "main.py" })).toBeTruthy();

    let pyWs: MockWebSocket | undefined;
    await waitFor(() => {
      pyWs = sockets.find((s) => s.url.includes(`/api/ws/workspaces/${pyWorkspace.id}`));
      expect(typeof pyWs?.onmessage).toBe("function");
    });

    const telemetryPayload = JSON.stringify({
      type: "container:telemetry",
      workspaceId: pyWorkspace.id,
      status: "running",
      cpuPercent: 12.5,
      memoryUsageMb: 215,
      memoryLimitMb: 256,
      pidsCurrent: 4,
      pidsLimit: 64
    });
    pyWs?.onmessage?.({ data: telemetryPayload });

    await waitFor(() => {
      const telemetryBar = screen.getByLabelText("Sandbox telemetry");
      expect(telemetryBar.textContent).toContain("Sandbox: Running | CPU: 12.5% | RAM: 215 / 256 MB | PIDs: 4 / 64");
      expect(telemetryBar.className).toContain("telemetry-warn");
    });
    vi.unstubAllGlobals();
  });
});
