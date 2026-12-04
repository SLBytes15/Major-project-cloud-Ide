import Editor, { type OnMount } from "@monaco-editor/react";
import type * as Monaco from "monaco-editor";
import { MonacoBinding } from "y-monaco";
import { WebsocketProvider } from "y-websocket";
import * as Y from "yjs";
import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState
} from "react";
import type {
  CollaboratorRole,
  ContainerTelemetryDto,
  ExecutionLanguage,
  FileNodeDto,
  FileTreeDto,
  TemplateSummaryDto,
  WorkspaceDto,
  WsClientMessage
} from "@cloud-ide/shared";
import { WsServerMessageSchema } from "@cloud-ide/shared";
import FileExplorer from "./FileExplorer.js";
import QuickOpenModal from "./QuickOpenModal.js";
import TerminalPanel, { type OutputLine, type TerminalSessionStatus } from "./TerminalPanel.js";
import { createLspBridge, lspLanguageForEditor, type LspBridge } from "./lspClient.js";
import { browserLanguageForFile, runInBrowserWasm } from "./wasmRunner.js";
import { createApiClient, loginUser, registerUser } from "./api.js";
import {
  detectLanguage,
  editorTabsReducer,
  initialEditorTabsState,
  isTabDirty,
  parsePreviewPort,
  type EditorTab
} from "./editorTabs.js";
import { clearSessionToken, getSessionToken, saveSessionToken } from "./session.js";

const AUTOSAVE_DELAY_MS = 800;

export default function App() {
  const [token, setToken] = useState(getSessionToken);
  const [tokenDraft, setTokenDraft] = useState(token);
  const [authMode, setAuthMode] = useState<"login" | "register" | "devToken">("login");
  const [emailDraft, setEmailDraft] = useState("");
  const [nameDraft, setNameDraft] = useState("");
  const [passwordDraft, setPasswordDraft] = useState("");
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<CollaboratorRole>("editor");
  const [quickOpen, setQuickOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewPortDraft, setPreviewPortDraft] = useState("5173");
  const [previewNonce, setPreviewNonce] = useState(0);
  const [templates, setTemplates] = useState<TemplateSummaryDto[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState("blank");
  const [telemetry, setTelemetry] = useState<ContainerTelemetryDto | null>(null);
  const pendingEntryFileRef = useRef<{ workspaceId: string; path: string } | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceDto[]>([]);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(null);
  const [tree, setTree] = useState<FileTreeDto[]>([]);
  const [tabs, dispatchTabs] = useReducer(editorTabsReducer, initialEditorTabsState);
  const [workspaceNameDraft, setWorkspaceNameDraft] = useState("");
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);
  const [loadingWorkspaces, setLoadingWorkspaces] = useState(false);
  const [loadingTree, setLoadingTree] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saveMessage, setSaveMessage] = useState("");
  const [bottomPanel, setBottomPanel] = useState<"terminal" | "output">("terminal");
  const [outputLines, setOutputLines] = useState<OutputLine[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [terminalStatus, setTerminalStatus] = useState<TerminalSessionStatus>("Disconnected");
  const [collaborating, setCollaborating] = useState(false);
  const [peerCount, setPeerCount] = useState(0);
  const [execTarget, setExecTarget] = useState<"container" | "wasm">("container");
  const wsRef = useRef<WebSocket | null>(null);
  const terminalWriterRef = useRef<((text: string, reset?: boolean) => void) | null>(null);
  const editorInstanceRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const monacoApiRef = useRef<typeof Monaco | null>(null);
  const lspBridgeRef = useRef<LspBridge | null>(null);
  const savingIds = useRef(new Set<string>());
  const activeTab = tabs.tabs.find((tab) => tab.id === tabs.activeId) ?? null;
  const activeRunLanguage = activeTab ? executionLanguageForFile(activeTab.name) : null;
  const selectedWorkspace =
    workspaces.find((workspace) => workspace.id === selectedWorkspaceId) ?? null;
  const isViewer = selectedWorkspace?.role === "viewer";
  const isOwner = !selectedWorkspace?.role || selectedWorkspace.role === "owner";
  const validatedPreviewPort = parsePreviewPort(previewPortDraft);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "p") {
        event.preventDefault();
        if (selectedWorkspaceId) {
          setQuickOpen((open) => !open);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedWorkspaceId]);
  const api = useMemo(
    () => (token ? createApiClient(token) : null),
    [token]
  );

  useEffect(() => {
    if (!api) {
      setWorkspaces([]);
      setSelectedWorkspaceId(null);
      setTree([]);
      dispatchTabs({ type: "reset" });
      return;
    }

    let active = true;
    setLoadingWorkspaces(true);
    setError("");
    void api.listTemplates()
      .then((list) => {
        if (active) setTemplates(list);
      })
      .catch(() => undefined);

    void api.listWorkspaces()
      .then((result) => {
        if (!active) return;
        setWorkspaces(result);
        setSelectedWorkspaceId((current) =>
          current && result.some((workspace) => workspace.id === current)
            ? current
            : result[0]?.id ?? null
        );
      })
      .catch((cause: unknown) => {
        if (active) setError(messageForError(cause));
      })
      .finally(() => {
        if (active) setLoadingWorkspaces(false);
      });

    return () => {
      active = false;
    };
  }, [api]);

  useEffect(() => {
    if (!api || !selectedWorkspaceId) {
      setTree([]);
      dispatchTabs({ type: "reset" });
      return;
    }

    let active = true;
    setLoadingTree(true);
    setError("");
    setTree([]);
    dispatchTabs({ type: "reset" });
    void api.getFileTree(selectedWorkspaceId)
      .then((result) => {
        if (!active) return;
        setTree(result);
        const pending = pendingEntryFileRef.current;
        if (pending && pending.workspaceId === selectedWorkspaceId) {
          pendingEntryFileRef.current = null;
          const match = findNodeByPath(result, pending.path);
          if (match) {
            void api.getFileContent(selectedWorkspaceId, match.path).then((fileData) => {
              if (!active) return;
              dispatchTabs({
                type: "open",
                tab: toEditorTab(
                  match.node,
                  match.path,
                  fileData.content,
                  !fileData.isBinary && !fileData.tooLarge
                )
              });
            }).catch(() => undefined);
          }
        }
      })
      .catch((cause: unknown) => {
        if (active) setError(messageForError(cause));
      })
      .finally(() => {
        if (active) setLoadingTree(false);
      });

    return () => {
      active = false;
    };
  }, [api, selectedWorkspaceId]);

  const terminalSessionId = useMemo(
    () => (selectedWorkspaceId ? getOrCreateTerminalSessionId(selectedWorkspaceId) : "default"),
    [selectedWorkspaceId]
  );

  const registerTerminalWriter = useCallback(
    (writer: ((text: string, reset?: boolean) => void) | null) => {
      terminalWriterRef.current = writer;
    },
    []
  );

  const appendOutputLine = useCallback((kind: OutputLine["kind"], text: string) => {
    setOutputLines((current) => [
      ...current.slice(-500),
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, kind, text }
    ]);
  }, []);

  useEffect(() => {
    if (!token || !selectedWorkspaceId || typeof WebSocket === "undefined") {
      setWsConnected(false);
      wsRef.current?.close();
      wsRef.current = null;
      return;
    }

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${window.location.host}/api/ws/workspaces/${encodeURIComponent(selectedWorkspaceId)}?token=${encodeURIComponent(token)}`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      setWsConnected(true);
      setTerminalStatus("Connected");
      ws.send(
        JSON.stringify({
          type: "terminal:attach",
          workspaceId: selectedWorkspaceId,
          sessionId: terminalSessionId,
          cols: 80,
          rows: 24
        })
      );
    };

    ws.onmessage = (event) => {
      let json: unknown;
      try {
        json = JSON.parse(String(event.data));
      } catch {
        return;
      }
      const parsed = WsServerMessageSchema.safeParse(json);
      if (!parsed.success) return;

      const msg = parsed.data;
      if (msg.type === "terminal:output") {
        terminalWriterRef.current?.(msg.data);
      } else if (msg.type === "terminal:replay") {
        setTerminalStatus("Reconnected (buffered)");
        terminalWriterRef.current?.(msg.data, true);
      } else if (msg.type === "terminal:exit") {
        terminalWriterRef.current?.(`\r\n[terminal exited: ${msg.exitCode}]\r\n`);
      } else if (msg.type === "terminal:error") {
        terminalWriterRef.current?.(`\r\n[terminal error: ${msg.message}]\r\n`);
      } else if (msg.type === "exec:stdout") {
        appendOutputLine("stdout", msg.data);
      } else if (msg.type === "exec:stderr") {
        appendOutputLine("stderr", msg.data);
      } else if (msg.type === "exec:exit") {
        const flags = [
          msg.timedOut ? "TIMED OUT" : "",
          msg.oomKilled ? "OOM KILLED" : ""
        ]
          .filter(Boolean)
          .join(", ");
        appendOutputLine(
          "system",
          `\n[Process exited with code ${msg.exitCode} in ${msg.durationMs}ms${flags ? ` (${flags})` : ""}]\n`
        );
        setIsRunning(false);
      } else if (msg.type === "exec:error") {
        appendOutputLine("stderr", `\n[Execution error: ${msg.message}]\n`);
        setIsRunning(false);
      } else if (msg.type === "workspace:tree-updated") {
        if (msg.workspaceId === selectedWorkspaceId) {
          setTree(msg.tree as FileTreeDto[]);
        }
      } else if (msg.type === "container:telemetry") {
        if (msg.workspaceId === selectedWorkspaceId) {
          setTelemetry(msg);
        }
      }
    };

    ws.onclose = () => {
      setWsConnected(false);
      setTerminalStatus("Disconnected");
      setTelemetry(null);
      setIsRunning(false);
    };

    return () => {
      ws.close();
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
      setWsConnected(false);
      setTerminalStatus("Disconnected");
      setTelemetry(null);
    };
  }, [token, selectedWorkspaceId, terminalSessionId, appendOutputLine]);

  const sendWsMessage = useCallback((message: WsClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(message));
    }
  }, []);

  const refreshTree = useCallback(async (): Promise<FileTreeDto[]> => {
    if (!api || !selectedWorkspaceId) return [];
    const updatedTree = await api.getFileTree(selectedWorkspaceId);
    setTree(updatedTree);
    const paths = new Map<string, { name: string; path: string }>();
    for (const tab of tabs.tabs) {
      const location = findNodePath(updatedTree, tab.id);
      if (location) {
        paths.set(tab.id, { name: location.node.name, path: location.path });
      }
    }
    dispatchTabs({ type: "reconcile", paths });
    return updatedTree;
  }, [api, selectedWorkspaceId, tabs.tabs]);

  const saveTab = useCallback(async (tab: EditorTab): Promise<void> => {
    if (!api || !selectedWorkspaceId || !tab.editable || !isTabDirty(tab)) return;
    if (savingIds.current.has(tab.id)) return;

    savingIds.current.add(tab.id);
    setSaveMessage(`Saving ${tab.name}…`);
    setError("");
    try {
      await api.saveFile(selectedWorkspaceId, tab.path, tab.content);
      dispatchTabs({ type: "saved", id: tab.id, content: tab.content });
      setSaveMessage(`Saved ${tab.name}`);
    } catch (cause) {
      setError(messageForError(cause));
      setSaveMessage(`Could not save ${tab.name}`);
    } finally {
      savingIds.current.delete(tab.id);
    }
  }, [api, selectedWorkspaceId]);

  const runActiveFile = useCallback(async () => {
    if (!activeTab || !selectedWorkspaceId) return;

    const useBrowserWasm =
      execTarget === "wasm" || (!wsConnected && browserLanguageForFile(activeTab.name) !== null);

    if (useBrowserWasm) {
      setBottomPanel("output");
      setOutputLines([
        {
          id: `start-${Date.now()}`,
          kind: "system",
          text: `Running ${activeTab.path} in Browser Wasm/Worker...\n`
        }
      ]);
      setIsRunning(true);
      try {
        const result = await runInBrowserWasm(activeTab.name, activeTab.content);
        if (result.stdout) appendOutputLine("stdout", result.stdout);
        if (result.stderr) appendOutputLine("stderr", result.stderr);
        appendOutputLine(
          "system",
          `\n[Browser Wasm exited with code ${result.exitCode} in ${result.durationMs}ms${result.timedOut ? " (TIMED OUT)" : ""}]\n`
        );
      } finally {
        setIsRunning(false);
      }
      return;
    }

    if (!activeRunLanguage) return;
    if (activeTab.editable && isTabDirty(activeTab)) {
      await saveTab(activeTab);
    }
    setBottomPanel("output");
    setOutputLines([
      {
        id: `start-${Date.now()}`,
        kind: "system",
        text: `Running ${activeTab.path} (${activeRunLanguage})...\n`
      }
    ]);
    setIsRunning(true);
    sendWsMessage({
      type: "exec:start",
      workspaceId: selectedWorkspaceId,
      language: activeRunLanguage,
      entryFile: activeTab.path
    });
  }, [
    activeTab,
    selectedWorkspaceId,
    activeRunLanguage,
    execTarget,
    wsConnected,
    saveTab,
    sendWsMessage,
    appendOutputLine
  ]);

  useEffect(() => {
    const timers = tabs.tabs
      .filter((tab) => tab.editable && isTabDirty(tab) && !savingIds.current.has(tab.id))
      .map((tab) => window.setTimeout(() => {
        void saveTab(tab);
      }, AUTOSAVE_DELAY_MS));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [saveTab, tabs.tabs]);

  const saveActiveRef = useRef<() => void>(() => undefined);
  saveActiveRef.current = () => {
    if (activeTab) void saveTab(activeTab);
  };
  const onEditorMount: OnMount = (editor, monaco) => {
    editorInstanceRef.current = editor;
    monacoApiRef.current = monaco;
    editor.addCommand(
      monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS,
      () => saveActiveRef.current()
    );
  };

  useEffect(() => {
    lspBridgeRef.current?.dispose();
    lspBridgeRef.current = null;

    const editor = editorInstanceRef.current;
    const monaco = monacoApiRef.current;
    const model = editor?.getModel();
    if (!editor || !monaco || !model || !activeTab || !selectedWorkspaceId || !token) {
      return;
    }

    const lspLang = lspLanguageForEditor(detectLanguage(activeTab.name));
    if (!lspLang) return;

    const bridge = createLspBridge({
      monaco,
      model,
      workspaceId: selectedWorkspaceId,
      filePath: activeTab.path,
      language: lspLang,
      token
    });
    lspBridgeRef.current = bridge;

    return () => {
      bridge.dispose();
      if (lspBridgeRef.current === bridge) {
        lspBridgeRef.current = null;
      }
    };
  }, [activeTab?.id, activeTab?.path, activeTab?.name, selectedWorkspaceId, token]);

  useEffect(() => {
    if (!collaborating || !activeTab?.editable || !selectedWorkspaceId || !token) {
      setPeerCount(0);
      return;
    }

    const editor = editorInstanceRef.current;
    const model = editor?.getModel();
    if (!editor || !model || typeof WebSocket === "undefined") {
      setPeerCount(1);
      return;
    }

    const ydoc = new Y.Doc();
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const roomName = `${selectedWorkspaceId}:${encodeURIComponent(activeTab.path)}`;
    const provider = new WebsocketProvider(
      `${protocol}//${window.location.host}/api/collab`,
      roomName,
      ydoc,
      { params: { token } }
    );
    const ytext = ydoc.getText("monaco");
    if (ytext.length === 0 && activeTab.content.length > 0) {
      ytext.insert(0, activeTab.content);
    }

    const binding = new MonacoBinding(
      ytext,
      model,
      new Set([editor]),
      provider.awareness
    );

    const updatePeers = () => {
      setPeerCount(Math.max(1, provider.awareness.getStates().size));
    };
    provider.awareness.on("change", updatePeers);
    updatePeers();

    return () => {
      provider.awareness.off("change", updatePeers);
      binding.destroy();
      provider.destroy();
      ydoc.destroy();
      setPeerCount(0);
    };
  }, [collaborating, activeTab?.id, activeTab?.editable, activeTab?.path, selectedWorkspaceId, token]);

  async function submitAuthForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (authMode === "devToken") {
      const value = tokenDraft.trim();
      if (!value) {
        setError("Paste a signed development JWT to connect.");
        return;
      }
      saveSessionToken(value);
      setError("");
      setNotice("");
      setToken(value);
      return;
    }

    try {
      setAuthSubmitting(true);
      setError("");
      const auth =
        authMode === "register"
          ? await registerUser(emailDraft.trim(), nameDraft.trim(), passwordDraft)
          : await loginUser(emailDraft.trim(), passwordDraft);
      saveSessionToken(auth.token);
      setToken(auth.token);
      setPasswordDraft("");
      setNotice(`Signed in as ${auth.user.email}`);
    } catch (cause) {
      setError(messageForError(cause));
    } finally {
      setAuthSubmitting(false);
    }
  }

  async function inviteCollaborator(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!api || !selectedWorkspace) return;
    try {
      setError("");
      const updated = await api.addCollaborator(
        selectedWorkspace.id,
        inviteEmail.trim(),
        inviteRole
      );
      setWorkspaces((current) =>
        current.map((ws) => (ws.id === updated.id ? updated : ws))
      );
      setInviteEmail("");
      setNotice(`Shared workspace with ${inviteEmail.trim()} (${inviteRole})`);
    } catch (cause) {
      setError(messageForError(cause));
    }
  }

  async function removeCollaborator(userId: string) {
    if (!api || !selectedWorkspace) return;
    try {
      setError("");
      const updated = await api.removeCollaborator(selectedWorkspace.id, userId);
      setWorkspaces((current) =>
        current.map((ws) => (ws.id === updated.id ? updated : ws))
      );
      setNotice("Removed collaborator");
    } catch (cause) {
      setError(messageForError(cause));
    }
  }

  function disconnectSession() {
    if (tabs.tabs.some(isTabDirty) && !window.confirm("Discard unsaved editor changes and disconnect?")) {
      return;
    }
    clearSessionToken();
    setToken("");
    setTokenDraft("");
    setError("");
    setNotice("");
    setWorkspaces([]);
    setSelectedWorkspaceId(null);
    setTree([]);
    dispatchTabs({ type: "reset" });
  }

  async function createWorkspace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!api) return;
    const name = workspaceNameDraft.trim();
    if (!name) return;
    if (
      tabs.tabs.some(isTabDirty) &&
      !window.confirm("Discard unsaved editor changes and create a workspace?")
    ) {
      return;
    }

    try {
      setError("");
      const chosenTemplate = templates.find((t) => t.id === selectedTemplateId);
      const workspace = await api.createWorkspace(
        name,
        chosenTemplate ? chosenTemplate.id : undefined
      );
      if (chosenTemplate?.defaultEntryFile) {
        pendingEntryFileRef.current = {
          workspaceId: workspace.id,
          path: chosenTemplate.defaultEntryFile
        };
      }
      setWorkspaces((current) => [workspace, ...current]);
      setWorkspaceNameDraft("");
      setCreatingWorkspace(false);
      setSelectedWorkspaceId(workspace.id);
      setNotice(`Created workspace "${workspace.name}"`);
    } catch (cause) {
      setError(messageForError(cause));
    }
  }

  function switchWorkspace(workspaceId: string) {
    if (
      workspaceId !== selectedWorkspaceId &&
      tabs.tabs.some(isTabDirty) &&
      !window.confirm("Discard unsaved editor changes and switch workspace?")
    ) {
      return;
    }
    setSelectedWorkspaceId(workspaceId || null);
    setNotice("");
  }

  async function deleteSelectedWorkspace() {
    if (!api || !selectedWorkspace) return;
    const hasDirtyTabs = tabs.tabs.some(isTabDirty);
    const message = hasDirtyTabs
      ? `Delete "${selectedWorkspace.name}" and discard unsaved changes?`
      : `Delete workspace "${selectedWorkspace.name}"?`;
    if (!window.confirm(message)) return;

    try {
      await api.deleteWorkspace(selectedWorkspace.id);
      const remaining = workspaces.filter((workspace) => workspace.id !== selectedWorkspace.id);
      setWorkspaces(remaining);
      setSelectedWorkspaceId(remaining[0]?.id ?? null);
      setTree([]);
      dispatchTabs({ type: "reset" });
      setNotice(`Deleted workspace "${selectedWorkspace.name}"`);
      setError("");
    } catch (cause) {
      setError(messageForError(cause));
    }
  }

  async function createFile(
    parentId: string | null,
    name: string,
    kind: "file" | "directory"
  ) {
    if (!api || !selectedWorkspaceId) return;
    try {
      setError("");
      const node = await api.createFile(selectedWorkspaceId, parentId, name, kind, "");
      const updatedTree = await refreshTree();
      if (kind === "file") {
        const location = findNodePath(updatedTree, node.id);
        dispatchTabs({
          type: "open",
          tab: toEditorTab(node, location?.path ?? name, "", true)
        });
        setNotice(`Created ${name}`);
      } else {
        setNotice(`Created folder ${name}`);
      }
    } catch (cause) {
      setError(messageForError(cause));
    }
  }

  async function openFile(node: FileTreeDto, path: string) {
    if (node.kind !== "file" || !api || !selectedWorkspaceId) return;
    const alreadyOpen = tabs.tabs.find((tab) => tab.id === node.id);
    if (alreadyOpen) {
      dispatchTabs({ type: "open", tab: alreadyOpen });
      return;
    }

    try {
      setError("");
      const fileData = await api.getFileContent(selectedWorkspaceId, path);
      const editable = !isViewer && !fileData.isBinary && !fileData.tooLarge;
      dispatchTabs({
        type: "open",
        tab: toEditorTab(node, path, fileData.content, editable)
      });
      if (isViewer) {
        setNotice("Opened in read-only viewer mode.");
      } else if (fileData.isBinary) {
        setNotice("Binary file cannot be edited in Monaco.");
      } else if (fileData.tooLarge) {
        setNotice(`File exceeds 1 MB (${fileData.sizeBytes} bytes) and is opened read-only.`);
      } else {
        setNotice("");
      }
    } catch (cause) {
      setError(messageForError(cause));
    }
  }

  async function renameFile(node: FileTreeDto, path: string, name: string) {
    if (!api || !selectedWorkspaceId) return;
    try {
      setError("");
      await api.renameFile(selectedWorkspaceId, path, name);
      await refreshTree();
      setNotice(`Renamed to ${name}`);
    } catch (cause) {
      setError(messageForError(cause));
    }
  }

  async function deleteFile(node: FileTreeDto, path: string) {
    if (!api || !selectedWorkspaceId) return;
    const descendantIds = collectNodeIds(node);
    const dirty = tabs.tabs.some(
      (tab) => descendantIds.includes(tab.id) && isTabDirty(tab)
    );
    const prompt = dirty
      ? `Delete "${node.name}" and discard unsaved changes?`
      : `Delete "${node.name}"?`;
    if (!window.confirm(prompt)) return;

    try {
      await api.deleteFile(selectedWorkspaceId, path);
      dispatchTabs({ type: "remove", ids: descendantIds });
      await refreshTree();
      setNotice(`Deleted ${node.name}`);
      setError("");
    } catch (cause) {
      setError(messageForError(cause));
    }
  }

  function closeTab(tab: EditorTab) {
    if (
      isTabDirty(tab) &&
      !window.confirm(`Close "${tab.name}" and discard unsaved changes?`)
    ) {
      return;
    }
    dispatchTabs({ type: "close", id: tab.id });
  }

  if (!token) {
    return (
      <main className="session-screen">
        <form className="session-card" onSubmit={(event) => void submitAuthForm(event)}>
          <div className="brand"><span className="brand-mark">C</span> Cloud IDE</div>
          <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
            <button
              type="button"
              role="tab"
              aria-selected={authMode === "login"}
              className={`auth-tab ${authMode === "login" ? "active" : ""}`}
              onClick={() => { setAuthMode("login"); setError(""); }}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={authMode === "register"}
              className={`auth-tab ${authMode === "register" ? "active" : ""}`}
              onClick={() => { setAuthMode("register"); setError(""); }}
            >
              Create Account
            </button>
          </div>
          {authMode === "devToken" ? (
            <>
              <h1>Connect with Development JWT</h1>
              <label htmlFor="dev-token">Development JWT</label>
              <textarea
                id="dev-token"
                autoComplete="off"
                value={tokenDraft}
                onChange={(event) => setTokenDraft(event.target.value)}
                placeholder="Paste JWT here"
                required
              />
            </>
          ) : (
            <>
              <h1>{authMode === "register" ? "Create your account" : "Sign in to Cloud IDE"}</h1>
              {authMode === "register" && (
                <>
                  <label htmlFor="auth-name">Name</label>
                  <input
                    id="auth-name"
                    type="text"
                    value={nameDraft}
                    onChange={(event) => setNameDraft(event.target.value)}
                    placeholder="Ada Lovelace"
                    required
                  />
                </>
              )}
              <label htmlFor="auth-email">Email</label>
              <input
                id="auth-email"
                type="email"
                value={emailDraft}
                onChange={(event) => setEmailDraft(event.target.value)}
                placeholder="you@example.com"
                required
              />
              <label htmlFor="auth-password">Password</label>
              <input
                id="auth-password"
                type="password"
                value={passwordDraft}
                onChange={(event) => setPasswordDraft(event.target.value)}
                placeholder="At least 8 characters"
                minLength={authMode === "register" ? 8 : 1}
                required
              />
            </>
          )}
          {error && <div className="error-banner" role="alert">{error}</div>}
          <button className="primary-button" type="submit" disabled={authSubmitting}>
            {authSubmitting
              ? "Please wait..."
              : authMode === "register"
                ? "Create Account"
                : authMode === "devToken"
                  ? "Connect"
                  : "Sign In"}
          </button>
          <button
            type="button"
            className="quiet-button"
            onClick={() => {
              setAuthMode(authMode === "devToken" ? "login" : "devToken");
              setError("");
            }}
          >
            {authMode === "devToken" ? "Use email & password instead" : "Use development JWT instead"}
          </button>
        </form>
      </main>
    );
  }

  return (
    <main className="ide">
      <header className="topbar">
        <div className="brand"><span className="brand-mark">C</span> Cloud IDE</div>
        {selectedWorkspace ? (
          <label className="workspace-picker">
            <span className="visually-hidden">Workspace</span>
            <select
              aria-label="Workspace"
              value={selectedWorkspace.id}
              onChange={(event) => switchWorkspace(event.target.value)}
            >
              {workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>{workspace.name}</option>
              ))}
            </select>
          </label>
        ) : (
          <div className="workspace-name">No workspace selected</div>
        )}
        <div className="topbar-actions">
          {selectedWorkspace?.role && (
            <span className="role-badge">{selectedWorkspace.role}</span>
          )}
          {selectedWorkspace && isOwner && (
            <button
              type="button"
              className="quiet-button"
              onClick={() => setShareOpen(true)}
            >
              Share
            </button>
          )}
          <button type="button" className="quiet-button" onClick={disconnectSession}>Disconnect</button>
        </div>
      </header>
      {shareOpen && selectedWorkspace && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Share workspace">
          <div className="modal-card">
            <div className="modal-header">
              <h2>Share "{selectedWorkspace.name}"</h2>
              <button type="button" className="quiet-button" onClick={() => setShareOpen(false)}>Close</button>
            </div>
            <p className="modal-hint">
              Shareable link: <code>{`${window.location.origin}/?workspace=${selectedWorkspace.id}`}</code>
            </p>
            <form className="share-form" onSubmit={(event) => void inviteCollaborator(event)}>
              <input
                type="email"
                aria-label="Collaborator email"
                placeholder="collaborator@example.com"
                value={inviteEmail}
                onChange={(event) => setInviteEmail(event.target.value)}
                required
              />
              <select
                aria-label="Collaborator role"
                value={inviteRole}
                onChange={(event) => setInviteRole(event.target.value as CollaboratorRole)}
              >
                <option value="editor">Editor</option>
                <option value="viewer">Viewer</option>
              </select>
              <button type="submit" className="primary-button">Invite</button>
            </form>
            <div className="collaborator-list">
              {(selectedWorkspace.collaborators ?? []).length === 0 ? (
                <p className="modal-hint">No collaborators yet.</p>
              ) : (
                (selectedWorkspace.collaborators ?? []).map((collab) => (
                  <div key={collab.userId} className="collaborator-row">
                    <span>{collab.email} ({collab.role})</span>
                    <button
                      type="button"
                      className="quiet-button"
                      onClick={() => void removeCollaborator(collab.userId)}
                    >
                      Remove
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
      <div className="workbench">
        {creatingWorkspace && (
          <div
            className="modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="New workspace template gallery"
          >
            <form
              className="modal-card template-gallery-card"
              onSubmit={(event) => void createWorkspace(event)}
            >
              <div className="modal-header">
                <h2>Create Workspace</h2>
                <button
                  className="quiet-button"
                  type="button"
                  onClick={() => setCreatingWorkspace(false)}
                >
                  Cancel
                </button>
              </div>
              {templates.length > 0 && (
                <div className="template-grid" aria-label="Workspace templates">
                  {templates.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      aria-pressed={selectedTemplateId === tpl.id}
                      className={`template-card ${selectedTemplateId === tpl.id ? "selected" : ""}`}
                      onClick={() => setSelectedTemplateId(tpl.id)}
                    >
                      <div className="template-card-header">
                        <strong>{tpl.name}</strong>
                        <span className="template-lang">{tpl.language}</span>
                      </div>
                      <p>{tpl.description}</p>
                      <small>{tpl.files.map((f) => f.path).join(", ")}</small>
                    </button>
                  ))}
                </div>
              )}
              <div className="template-name-row">
                <input
                  autoFocus
                  aria-label="New workspace name"
                  placeholder="Workspace name"
                  value={workspaceNameDraft}
                  onChange={(event) => setWorkspaceNameDraft(event.target.value)}
                  required
                  maxLength={80}
                />
                <button className="primary-button" type="submit">Create</button>
              </div>
            </form>
          </div>
        )}
        <aside className="activity-rail" aria-label="Activity bar">
          <button className="rail-button active" aria-label="Explorer">▤</button>
          <button className="rail-button" aria-label="Search" disabled>⌕</button>
          <button className="rail-button" aria-label="Source control" disabled>⑂</button>
        </aside>
        <section className="sidebar">
          <div className="workspace-controls">
            <button
              type="button"
              className="new-workspace-button"
              onClick={() => setCreatingWorkspace(true)}
            >
              + New workspace
            </button>
            {selectedWorkspace && (
              <button
                type="button"
                className="delete-workspace-button"
                onClick={() => void deleteSelectedWorkspace()}
                aria-label={`Delete workspace ${selectedWorkspace.name}`}
              >
                Delete workspace
              </button>
            )}
          </div>
          {loadingWorkspaces && <div className="sidebar-message">Loading workspaces…</div>}
          {loadingTree && <div className="sidebar-message">Loading files…</div>}
          {selectedWorkspace ? (
            <FileExplorer
              tree={tree}
              workspaceName={selectedWorkspace.name}
              activeFileId={activeTab?.id ?? null}
              onOpen={openFile}
              onCreate={(parentId, name, kind) => void createFile(parentId, name, kind)}
              onRename={(node, path, name) => void renameFile(node, path, name)}
              onDelete={(node, path) => void deleteFile(node, path)}
            />
          ) : !loadingWorkspaces ? (
            <div className="empty-workspace">
              <p>Create a workspace to start editing.</p>
              <button className="primary-button" onClick={() => setCreatingWorkspace(true)}>
                Create workspace
              </button>
            </div>
          ) : null}
        </section>
        <section className="editor-area" aria-label="Code editor">
          <div className="tab-bar" role="tablist" aria-label="Open files">
            {tabs.tabs.map((tab) => (
              <div
                className={`tab ${tab.id === tabs.activeId ? "active" : ""}`}
                key={tab.id}
                role="presentation"
              >
                <button
                  className="tab-select"
                  type="button"
                  role="tab"
                  aria-label={`${tab.name}${isTabDirty(tab) ? "*" : ""}`}
                  aria-selected={tab.id === tabs.activeId}
                  onClick={() => dispatchTabs({ type: "select", id: tab.id })}
                >
                  <span className="file-icon">TS</span>
                  {tab.name}{isTabDirty(tab) ? "*" : ""}
                </button>
                <button
                  className="tab-close"
                  type="button"
                  aria-label={`Close ${tab.name}`}
                  onClick={() => closeTab(tab)}
                >
                  ×
                </button>
              </div>
            ))}
            <div className="tab-bar-actions">
              {selectedWorkspace && (
                <button
                  className={`collab-button ${previewOpen ? "active" : ""}`}
                  type="button"
                  aria-pressed={previewOpen}
                  onClick={() => setPreviewOpen((open) => !open)}
                >
                  Preview
                </button>
              )}
              {activeTab?.editable && (
                <button
                  className={`collab-button ${collaborating ? "active" : ""}`}
                  type="button"
                  aria-pressed={collaborating}
                  onClick={() => setCollaborating((current) => !current)}
                >
                  {collaborating ? `Live Sync (${peerCount})` : "Collaborate"}
                </button>
              )}
              {activeTab && (activeRunLanguage || browserLanguageForFile(activeTab.name)) && (
                <>
                  <select
                    className="exec-target-select"
                    aria-label="Execution target"
                    value={execTarget}
                    onChange={(event) =>
                      setExecTarget(event.currentTarget.value as "container" | "wasm")
                    }
                  >
                    <option value="container">Sandbox Container</option>
                    <option value="wasm">Browser Wasm</option>
                  </select>
                  <button
                    className="run-button"
                    type="button"
                    onClick={() => void runActiveFile()}
                    disabled={
                      isRunning ||
                      (execTarget === "container" &&
                        !wsConnected &&
                        !browserLanguageForFile(activeTab.name))
                    }
                  >
                    {isRunning ? "Running..." : "Run"}
                  </button>
                </>
              )}
              {activeTab?.editable && (
                <button
                  className="save-button"
                  type="button"
                  onClick={() => void saveTab(activeTab)}
                  disabled={!isTabDirty(activeTab)}
                >
                  Save
                </button>
              )}
            </div>
          </div>
          <div className={`editor-split ${previewOpen ? "with-preview" : ""}`}>
            <div className="editor-canvas">
              {activeTab ? (
                <>
                  {!activeTab.editable && (
                    <div className="read-only-banner" role="status">
                      This file is binary or exceeds the 1 MB editor limit and is opened in read-only mode.
                    </div>
                  )}
                  <Editor
                    height="100%"
                    language={detectLanguage(activeTab.name)}
                    theme="vs-dark"
                    value={activeTab.content}
                    onChange={(value) => {
                      const nextValue = value ?? "";
                      lspBridgeRef.current?.didChange(nextValue);
                      dispatchTabs({
                        type: "change",
                        id: activeTab.id,
                        content: nextValue
                      });
                    }}
                    onMount={onEditorMount}
                    options={{
                      minimap: { enabled: false },
                      fontSize: 14,
                      automaticLayout: true,
                      scrollBeyondLastLine: false,
                      padding: { top: 18 },
                      readOnly: !activeTab.editable
                    }}
                  />
                </>
              ) : (
                <div className="welcome-panel">
                  <div className="welcome-mark">C</div>
                  <h1>{selectedWorkspace ? selectedWorkspace.name : "Cloud IDE"}</h1>
                  <p>Choose a file in the explorer, or press Ctrl/Cmd+P to quick-open.</p>
                </div>
              )}
            </div>
            {previewOpen && selectedWorkspace && (
              <section className="preview-pane" aria-label="Live web preview">
                <div className="preview-toolbar">
                  <label className="preview-port-label">
                    Port
                    <input
                      type="number"
                      aria-label="Preview port"
                      min={3000}
                      max={9999}
                      value={previewPortDraft}
                      onChange={(event) => setPreviewPortDraft(event.currentTarget.value)}
                    />
                  </label>
                  <span className="preview-url">
                    {validatedPreviewPort
                      ? `/api/workspaces/${selectedWorkspace.id}/preview/${validatedPreviewPort}/`
                      : "Invalid port (use 3000–9999)"}
                  </span>
                  <button
                    type="button"
                    className="quiet-button"
                    disabled={!validatedPreviewPort}
                    onClick={() => setPreviewNonce((n) => n + 1)}
                  >
                    Refresh
                  </button>
                </div>
                {validatedPreviewPort ? (
                  <iframe
                    key={`${validatedPreviewPort}-${previewNonce}`}
                    title="Live web preview"
                    className="preview-iframe"
                    sandbox="allow-scripts allow-forms allow-same-origin"
                    src={`/api/workspaces/${encodeURIComponent(selectedWorkspace.id)}/preview/${validatedPreviewPort}/`}
                  />
                ) : (
                  <div className="error-banner" role="alert">
                    Preview port must be between 3000 and 9999.
                  </div>
                )}
              </section>
            )}
          </div>
          <QuickOpenModal
            open={quickOpen}
            tree={tree}
            onClose={() => setQuickOpen(false)}
            onSelect={(node, path) => void openFile(node, path)}
          />
          <TerminalPanel
            workspaceId={selectedWorkspaceId}
            terminalSessionId={terminalSessionId}
            terminalStatus={terminalStatus}
            activePanel={bottomPanel}
            onSelectPanel={setBottomPanel}
            outputLines={outputLines}
            isRunning={isRunning}
            onClearOutput={() => setOutputLines([])}
            onSendWs={sendWsMessage}
            registerTerminalWriter={registerTerminalWriter}
            wsConnected={wsConnected}
          />
          <footer className="statusbar">
            <span>{activeTab?.path ?? "No file open"}</span>
            {activeTab && <span>{detectLanguage(activeTab.name)}</span>}
            <span aria-live="polite">{saveMessage}</span>
            {error && <span className="status-error" role="alert">{error}</span>}
            {notice && !error && <span className="status-notice" role="status">{notice}</span>}
            <span
              className={`telemetry-bar ${
                telemetry && telemetry.memoryUsageMb / telemetry.memoryLimitMb >= 0.8
                  ? "telemetry-warn"
                  : ""
              }`}
              aria-label="Sandbox telemetry"
            >
              {telemetry
                ? `Sandbox: ${telemetry.status === "running" ? "Running" : telemetry.status === "idle" ? "Idle" : "Stopped"} | CPU: ${telemetry.cpuPercent.toFixed(1)}% | RAM: ${telemetry.memoryUsageMb} / ${telemetry.memoryLimitMb} MB | PIDs: ${telemetry.pidsCurrent} / ${telemetry.pidsLimit}`
                : "Sandbox: Stopped | CPU: 0.0% | RAM: 0 / 256 MB | PIDs: 0 / 64"}
            </span>
            <span>{activeTab?.editable ? "Ready" : activeTab ? "Read-only" : "Cloud IDE"}</span>
          </footer>
        </section>
      </div>
    </main>
  );
}

function toEditorTab(
  node: FileNodeDto,
  path: string,
  content: string,
  editable: boolean
): EditorTab {
  return {
    id: node.id,
    workspaceId: node.workspaceId,
    parentId: node.parentId,
    name: node.name,
    kind: node.kind,
    createdAt: node.createdAt,
    updatedAt: node.updatedAt,
    path,
    content,
    savedContent: content,
    editable
  };
}

function findNodePath(
  tree: FileTreeDto[],
  id: string,
  parentPath = ""
): { node: FileTreeDto; path: string } | null {
  for (const node of tree) {
    const path = parentPath ? `${parentPath}/${node.name}` : node.name;
    if (node.id === id) return { node, path };
    const found = findNodePath(node.children, id, path);
    if (found) return found;
  }
  return null;
}

function findNodeByPath(
  tree: FileTreeDto[],
  targetPath: string,
  parentPath = ""
): { node: FileTreeDto; path: string } | null {
  for (const node of tree) {
    const path = parentPath ? `${parentPath}/${node.name}` : node.name;
    if (path === targetPath) return { node, path };
    const found = findNodeByPath(node.children, targetPath, path);
    if (found) return found;
  }
  return null;
}

function collectNodeIds(node: FileTreeDto): string[] {
  return [node.id, ...node.children.flatMap(collectNodeIds)];
}

function messageForError(cause: unknown): string {
  return cause instanceof Error ? cause.message : "An unexpected error occurred";
}

function executionLanguageForFile(filename: string): ExecutionLanguage | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".py")) return "python";
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) return "node";
  if (lower.endsWith(".cpp") || lower.endsWith(".cc") || lower.endsWith(".cxx")) return "cpp";
  if (lower.endsWith(".sh") || lower.endsWith(".bash")) return "bash";
  return null;
}

function getOrCreateTerminalSessionId(workspaceId: string): string {
  const key = `cloud_ide_term_session_${workspaceId}`;
  try {
    const existing = window.sessionStorage.getItem(key);
    if (existing) return existing;
    const created =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `term-${Date.now()}`;
    window.sessionStorage.setItem(key, created);
    return created;
  } catch {
    return "default";
  }
}
