import Editor, { type OnMount } from "@monaco-editor/react";
import { emmetCSS, emmetHTML } from "emmet-monaco-es";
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
  AiProposedEditDto,
  CollaboratorRole,
  ContainerTelemetryDto,
  ExecutionLanguage,
  FileNodeDto,
  FileTreeDto,
  GitStatusDto,
  TemplateSummaryDto,
  WorkspaceDto,
  WsClientMessage
} from "@cloud-ide/shared";
import { WsServerMessageSchema } from "@cloud-ide/shared";
import AiAssistantPanel from "./AiAssistantPanel.js";
import {
  Blocks,
  Bug,
  Eye,
  Files,
  GitBranch,
  Keyboard,
  LogOut,
  PanelBottom,
  PanelLeft,
  Play,
  Save,
  Search,
  Settings,
  Share2,
  Sparkles,
  Square,
  Users,
  X
} from "lucide-react";
import AppsDock from "./AppsDock.js";
import FileExplorer from "./FileExplorer.js";
import FileIcon from "./FileIcon.js";
import AuthArtwork from "./AuthArtwork.js";
import QuickOpenModal, { type CommandPaletteItem } from "./QuickOpenModal.js";
import ShortcutsModal from "./ShortcutsModal.js";
import SourceControlPanel from "./SourceControlPanel.js";
import WorkspaceProvisioningOverlay from "./WorkspaceProvisioningOverlay.js";
import { EditorSkeletonAndRingLoader, ExplorerSkeleton } from "./WorkspaceSkeletons.js";
import TerminalPanel, {
  type BottomPanelTab,
  type OutputLine,
  type TerminalSessionStatus
} from "./TerminalPanel.js";
import { createLspBridge, lspLanguageForEditor, type LspBridge } from "./lspClient.js";
import { browserLanguageForFile, runInBrowserWasm } from "./wasmRunner.js";
import { createApiClient, loginUser, registerUser, type AiByokOverride } from "./api.js";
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
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarView, setSidebarView] = useState<"explorer" | "git">("explorer");
  const [appsOpen, setAppsOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiAutocompleteEnabled, setAiAutocompleteEnabled] = useState(true);
  const [aiStatus, setAiStatus] = useState<{
    state: "idle" | "suggesting" | "ready" | "error";
    detail?: string;
  }>({ state: "idle" });
  const [byokOverride, setByokOverride] = useState<AiByokOverride>({});
  const [stagingOpen, setStagingOpen] = useState(false);
  const [stagingSubIndex, setStagingSubIndex] = useState(0);
  const [ideRevealKey, setIdeRevealKey] = useState(0);
  const [monacoInstance, setMonacoInstance] = useState<typeof Monaco | null>(null);
  const [terminalOpen, setTerminalOpen] = useState(true);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewPortDraft, setPreviewPortDraft] = useState("5173");
  const [previewNonce, setPreviewNonce] = useState(0);
  const [gitStatus, setGitStatus] = useState<GitStatusDto | null>(null);
  const [gitLoading, setGitLoading] = useState(false);
  const [templates, setTemplates] = useState<TemplateSummaryDto[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState("blank");
  const [cloneUrlDraft, setCloneUrlDraft] = useState("");
  const [clonePatDraft, setClonePatDraft] = useState("");
  const [provisioning, setProvisioning] = useState<{
    open: boolean;
    ready: boolean;
    label: string;
  }>({ open: false, ready: false, label: "Workspace" });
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
  const [srAnnouncement, setSrAnnouncement] = useState("");
  const [saveMessage, setSaveMessage] = useState("");
  const [bottomPanel, setBottomPanel] = useState<BottomPanelTab>("terminal");
  const [cursorPos, setCursorPos] = useState<{ line: number; col: number }>({ line: 1, col: 1 });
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
    const params = new URLSearchParams(window.location.search);
    const authToken = params.get("auth_token");
    const authProvider = params.get("auth_provider");
    const authError = params.get("auth_error");
    if (!authToken && !authError) return;

    if (authToken) {
      saveSessionToken(authToken);
      setToken(authToken);
      setStagingSubIndex(0);
      setStagingOpen(true);
      const label = authProvider ? `Signed in with ${authProvider}` : "Signed in";
      setNotice(label);
      setSrAnnouncement(label);
    } else if (authError) {
      setError(authError);
    }

    params.delete("auth_token");
    params.delete("auth_provider");
    params.delete("auth_error");
    const nextSearch = params.toString();
    const cleanUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
    window.history.replaceState({}, "", cleanUrl);
  }, []);

  useEffect(() => {
    const isEditableTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
      if (target.isContentEditable) return true;
      if (target.closest(".xterm")) return true;
      return false;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      if (mod && (key === "k" || key === "p")) {
        event.preventDefault();
        if (selectedWorkspaceId) setQuickOpen((open) => !open);
        return;
      }

      if (mod && key === "s") {
        event.preventDefault();
        saveActiveRef.current();
        return;
      }

      if (mod && event.key === "Enter") {
        event.preventDefault();
        runActiveRef.current();
        return;
      }

      if (mod && key === "b") {
        event.preventDefault();
        setSidebarOpen((open) => !open);
        return;
      }

      if ((event.ctrlKey && event.key === "`") || (mod && key === "j")) {
        event.preventDefault();
        setTerminalOpen((open) => !open);
        return;
      }

      if (mod && event.shiftKey && key === "v") {
        event.preventDefault();
        if (selectedWorkspaceId) setPreviewOpen((open) => !open);
        return;
      }

      if (mod && (key === "i" || key === "l")) {
        event.preventDefault();
        setAiOpen((open) => {
          const next = !open;
          if (next) {
            window.setTimeout(() => {
              const el = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask AI Assistant"]');
              el?.focus();
            }, 30);
          }
          return next;
        });
        return;
      }

      if (mod && event.shiftKey && key === "g") {
        event.preventDefault();
        setSidebarView("git");
        setSidebarOpen(true);
        return;
      }

      if (event.altKey && !mod && /^[1-9]$/.test(event.key)) {
        const index = Number.parseInt(event.key, 10) - 1;
        const targetTab = tabs.tabs[index];
        if (targetTab) {
          event.preventDefault();
          dispatchTabs({ type: "select", id: targetTab.id });
        }
        return;
      }

      if ((mod && event.key === "/") || (event.shiftKey && event.key === "?" && !mod)) {
        if (isEditableTarget(event.target)) return;
        event.preventDefault();
        setShortcutsOpen((open) => !open);
        return;
      }

      if (event.key === "Escape") {
        if (shortcutsOpen) setShortcutsOpen(false);
        if (shareOpen) setShareOpen(false);
        if (creatingWorkspace) setCreatingWorkspace(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedWorkspaceId, tabs.tabs, shortcutsOpen, shareOpen, creatingWorkspace]);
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

  const refreshGitStatus = useCallback(async () => {
    if (!api || !selectedWorkspaceId) {
      setGitStatus(null);
      return;
    }
    setGitLoading(true);
    try {
      const next = await api.gitStatus(selectedWorkspaceId);
      setGitStatus(next);
    } catch {
      setGitStatus(null);
    } finally {
      setGitLoading(false);
    }
  }, [api, selectedWorkspaceId]);

  const runGitAction = useCallback(
    async (action: () => Promise<GitStatusDto>, successMessage: string) => {
      setGitLoading(true);
      setError("");
      try {
        const next = await action();
        setGitStatus(next);
        setNotice(successMessage);
      } catch (cause) {
        setError(messageForError(cause));
      } finally {
        setGitLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void refreshGitStatus();
  }, [refreshGitStatus]);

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
      if (previewOpen && /\.(html?|css|jsx?|tsx?)$/i.test(tab.name)) {
        setPreviewNonce((n) => n + 1);
      }
    } catch (cause) {
      setError(messageForError(cause));
      setSaveMessage(`Could not save ${tab.name}`);
    } finally {
      savingIds.current.delete(tab.id);
    }
  }, [api, previewOpen, selectedWorkspaceId]);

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
  const runActiveRef = useRef<() => void>(() => undefined);
  runActiveRef.current = () => {
    void runActiveFile();
  };
  const emmetRegisteredRef = useRef(false);
  const onEditorMount: OnMount = (editor, monaco) => {
    editorInstanceRef.current = editor;
    monacoApiRef.current = monaco;
    setMonacoInstance(monaco);
    if (!emmetRegisteredRef.current) {
      emmetRegisteredRef.current = true;
      emmetHTML(monaco);
      emmetCSS(monaco);
      monaco.editor.defineTheme("futuristic-obsidian", {
        base: "vs-dark",
        inherit: true,
        rules: [],
        colors: {
          "editor.background": "#151619",
          "editorGutter.background": "#151619",
          "editorLineNumber.foreground": "#626875",
          "editorLineNumber.activeForeground": "#E7E9EE",
          "editor.lineHighlightBackground": "#1D1F25",
          "editor.selectionBackground": "#2C3147"
        }
      });
      monaco.editor.setTheme("futuristic-obsidian");
    }
    editor.onDidChangeCursorPosition((event) => {
      setCursorPos({
        line: event.position.lineNumber,
        col: event.position.column
      });
    });
    editor.addCommand(
      monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS,
      () => saveActiveRef.current()
    );
    editor.addCommand(
      monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter,
      () => runActiveRef.current()
    );
  };

  const paletteCommands = useMemo<CommandPaletteItem[]>(
    () => [
      { id: "cmd-run", label: "Run Code", shortcut: "⌘⏎", action: () => runActiveRef.current() },
      { id: "cmd-save", label: "Save File", shortcut: "⌘S", action: () => saveActiveRef.current() },
      {
        id: "cmd-new-ws",
        label: "New Workspace",
        action: () => setCreatingWorkspace(true)
      },
      {
        id: "cmd-explorer",
        label: "Toggle Explorer",
        shortcut: "⌘B",
        action: () => setSidebarOpen((o) => !o)
      },
      {
        id: "cmd-terminal",
        label: "Toggle Terminal",
        shortcut: "⌘J",
        action: () => setTerminalOpen((o) => !o)
      },
      {
        id: "cmd-preview",
        label: "Toggle Live Preview",
        shortcut: "⌘⇧V",
        action: () => setPreviewOpen((o) => !o)
      },
      {
        id: "cmd-ai",
        label: "Toggle AI Assistant",
        shortcut: "⌘I",
        action: () => setAiOpen((o) => !o)
      },
      {
        id: "cmd-git",
        label: "Open Source Control",
        shortcut: "⌘⇧G",
        action: () => {
          setSidebarView("git");
          setSidebarOpen(true);
        }
      },
      {
        id: "cmd-apps",
        label: "Open Integrated Apps",
        action: () => setAppsOpen((o) => !o)
      },
      {
        id: "cmd-ai-ac",
        label: "Toggle AI Autocomplete",
        action: () => setAiAutocompleteEnabled((o) => !o)
      },
      {
        id: "cmd-shortcuts",
        label: "View Keyboard Shortcuts",
        shortcut: "⌘/",
        action: () => setShortcutsOpen(true)
      }
    ],
    []
  );

  useEffect(() => {
    const monaco = monacoInstance;
    if (
      !monaco ||
      !aiAutocompleteEnabled ||
      !api ||
      !selectedWorkspaceId ||
      typeof monaco.languages?.registerInlineCompletionsProvider !== "function"
    ) {
      return;
    }

    const supportedLanguages = [
      "html",
      "css",
      "javascript",
      "typescript",
      "python",
      "cpp",
      "json",
      "markdown"
    ];

    const provider = monaco.languages.registerInlineCompletionsProvider(supportedLanguages, {
      provideInlineCompletions: async (model, position, _context, token) => {
        if (!activeTab?.editable) {
          return { items: [] };
        }
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(resolve, 350);
          token.onCancellationRequested(() => {
            window.clearTimeout(timer);
            resolve();
          });
        });
        if (token.isCancellationRequested) {
          return { items: [] };
        }
        setAiStatus({ state: "suggesting", detail: "Fetching Gemini inline suggestion..." });
        try {
          const offset = model.getOffsetAt(position);
          const fullText = model.getValue();
          const res = await api.aiComplete(
            selectedWorkspaceId,
            {
              filePath: activeTab.path,
              language: detectLanguage(activeTab.name),
              prefix: fullText.slice(0, offset),
              suffix: fullText.slice(offset)
            },
            byokOverride
          );
          if (token.isCancellationRequested || !res.completion) {
            setAiStatus({ state: "idle" });
            return { items: [] };
          }
          setAiStatus({ state: "ready", detail: `Press Tab to accept (${res.model})` });
          return {
            items: [
              {
                insertText: res.completion,
                range: new monaco.Range(
                  position.lineNumber,
                  position.column,
                  position.lineNumber,
                  position.column
                )
              }
            ]
          };
        } catch (cause) {
          setAiStatus({
            state: "error",
            detail: cause instanceof Error ? cause.message : "AI autocomplete error"
          });
          return { items: [] };
        }
      },
      disposeInlineCompletions: () => {}
    });

    return () => {
      provider.dispose();
    };
  }, [
    monacoInstance,
    aiAutocompleteEnabled,
    api,
    selectedWorkspaceId,
    activeTab?.path,
    activeTab?.name,
    activeTab?.editable,
    byokOverride
  ]);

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
      triggerStagingScreen();
      if (authMode === "register") {
        setProvisioning({
          open: true,
          ready: true,
          label: auth.user.name || "Your Workspace"
        });
      }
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
      const cloneUrl = cloneUrlDraft.trim();
      setProvisioning({ open: true, ready: false, label: name });
      const workspace = await api.createWorkspace(
        name,
        !cloneUrl && chosenTemplate ? chosenTemplate.id : undefined
      );
      if (cloneUrl) {
        const clonedStatus = await api.gitClone(workspace.id, {
          url: cloneUrl,
          ...(clonePatDraft.trim() ? { token: clonePatDraft.trim() } : {})
        });
        setGitStatus(clonedStatus);
      } else if (chosenTemplate?.defaultEntryFile) {
        pendingEntryFileRef.current = {
          workspaceId: workspace.id,
          path: chosenTemplate.defaultEntryFile
        };
      }
      setWorkspaces((current) => [workspace, ...current]);
      setWorkspaceNameDraft("");
      setCloneUrlDraft("");
      setClonePatDraft("");
      setCreatingWorkspace(false);
      setSelectedWorkspaceId(workspace.id);
      setProvisioning({ open: true, ready: true, label: workspace.name });
      setNotice(
        cloneUrl
          ? `Cloned repository into "${workspace.name}"`
          : `Created workspace "${workspace.name}"`
      );
    } catch (cause) {
      setProvisioning({ open: false, ready: false, label: "" });
      setError(messageForError(cause));
    }
  }

  const triggerStagingScreen = useCallback(() => {
    setStagingSubIndex(0);
    setStagingOpen(true);
  }, []);

  useEffect(() => {
    if (!stagingOpen) return;
    const subTimer = window.setTimeout(() => setStagingSubIndex(1), 650);
    const doneTimer = window.setTimeout(() => {
      setStagingOpen(false);
      setIdeRevealKey((k) => k + 1);
    }, 1400);
    return () => {
      window.clearTimeout(subTimer);
      window.clearTimeout(doneTimer);
    };
  }, [stagingOpen]);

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
    triggerStagingScreen();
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

  async function uploadDroppedFiles(
    droppedFiles: Array<{ relativePath: string; content: string }>
  ) {
    if (!api || !selectedWorkspaceId || droppedFiles.length === 0) return;
    try {
      setError("");
      let currentTree = tree;
      let lastUploaded: { node: FileNodeDto; path: string; content: string } | null = null;

      const findChild = (
        nodes: FileTreeDto[],
        parentId: string | null,
        name: string
      ): FileTreeDto | undefined => {
        if (parentId === null) {
          return nodes.find((n) => n.name === name);
        }
        const findIn = (list: FileTreeDto[]): FileTreeDto | undefined => {
          for (const item of list) {
            if (item.id === parentId) {
              return item.children.find((c) => c.name === name);
            }
            const nested = findIn(item.children);
            if (nested) return nested;
          }
          return undefined;
        };
        return findIn(nodes);
      };

      for (const item of droppedFiles) {
        const segments = item.relativePath.split("/").filter(Boolean);
        if (segments.length === 0) continue;

        let parentId: string | null = null;
        for (let i = 0; i < segments.length - 1; i += 1) {
          const dirName = segments[i]!;
          const existingDir = findChild(currentTree, parentId, dirName);
          if (existingDir && existingDir.kind === "directory") {
            parentId = existingDir.id;
          } else {
            const createdDir = await api.createFile(
              selectedWorkspaceId,
              parentId,
              dirName,
              "directory"
            );
            parentId = createdDir.id;
            currentTree = await refreshTree();
          }
        }

        const fileName = segments[segments.length - 1]!;
        const existingFile = findChild(currentTree, parentId, fileName);
        if (existingFile && existingFile.kind === "file") {
          await api.saveFile(selectedWorkspaceId, item.relativePath, item.content);
          lastUploaded = { node: existingFile, path: item.relativePath, content: item.content };
        } else {
          const createdFile = await api.createFile(
            selectedWorkspaceId,
            parentId,
            fileName,
            "file",
            item.content
          );
          lastUploaded = { node: createdFile, path: item.relativePath, content: item.content };
        }
      }

      const updatedTree = await refreshTree();
      if (lastUploaded) {
        const location = findNodePath(updatedTree, lastUploaded.node.id);
        dispatchTabs({
          type: "open",
          tab: toEditorTab(
            lastUploaded.node,
            location?.path ?? lastUploaded.path,
            lastUploaded.content,
            true
          )
        });
      }
      setNotice(
        droppedFiles.length === 1
          ? `Uploaded ${droppedFiles[0]!.relativePath}`
          : `Uploaded ${droppedFiles.length} files`
      );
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
      <main className="auth-split">
        <section className="auth-left">
          <header className="auth-topbar">
            <div className="auth-brand">
              <span className="auth-brand-mark">C</span>
              <span>Cloud IDE</span>
            </div>
            <div className="auth-pills" aria-label="Platform capabilities">
              <span className="auth-pill">Docker Sandbox</span>
              <span className="auth-pill">Yjs Multiplayer</span>
              <span className="auth-pill">LSP + Wasm</span>
            </div>
          </header>

          <form className="auth-form-wrap" onSubmit={(event) => void submitAuthForm(event)}>
            <div className="auth-heading-group">
              <h1 className="auth-display-title">Cloud IDE</h1>
              <p className="auth-subtitle">
                Isolated Docker sandboxes, real-time Yjs collaboration, and instant web previews in your browser.
              </p>
            </div>

            {authMode !== "devToken" && (
              <>
                <div className="oauth-buttons">
                  <button
                    type="button"
                    className="oauth-btn"
                    onClick={() => window.location.assign("/api/auth/oauth/github")}
                  >
                    <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">
                      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
                    </svg>
                    Continue with GitHub
                  </button>
                  <button
                    type="button"
                    className="oauth-btn"
                    onClick={() => window.location.assign("/api/auth/oauth/google")}
                  >
                    <svg viewBox="0 0 18 18" width="16" height="16" aria-hidden="true">
                      <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62Z" />
                      <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18Z" />
                      <path fill="#FBBC05" d="M3.97 10.72A5.41 5.41 0 0 1 3.68 9c0-.6.1-1.18.29-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.82.96 4.05l3.01-2.33Z" />
                      <path fill="#EA4335" d="M9 3.58c1.32 0 2.51.45 3.44 1.35l2.58-2.59C13.46.89 11.43 0 9 0A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58Z" />
                    </svg>
                    Continue with Google
                  </button>
                </div>
                <div className="auth-divider"><span>or continue with email</span></div>
              </>
            )}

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
              <div className="auth-fields">
                <div className="auth-field">
                  <label htmlFor="dev-token">Development JWT</label>
                  <textarea
                    id="dev-token"
                    autoComplete="off"
                    value={tokenDraft}
                    onChange={(event) => setTokenDraft(event.target.value)}
                    placeholder="Paste JWT here"
                    required
                  />
                </div>
              </div>
            ) : (
              <div className="auth-fields">
                {authMode === "register" && (
                  <div className="auth-field">
                    <label htmlFor="auth-name">Name</label>
                    <input
                      id="auth-name"
                      type="text"
                      value={nameDraft}
                      onChange={(event) => setNameDraft(event.target.value)}
                      placeholder="Ada Lovelace"
                      required
                    />
                  </div>
                )}
                <div className="auth-field">
                  <label htmlFor="auth-email">Email</label>
                  <input
                    id="auth-email"
                    type="email"
                    value={emailDraft}
                    onChange={(event) => setEmailDraft(event.target.value)}
                    placeholder="you@example.com"
                    required
                  />
                </div>
                <div className="auth-field">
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
                </div>
              </div>
            )}

            {error && <div className="error-banner" role="alert">{error}</div>}

            <button className="auth-submit-btn" type="submit" disabled={authSubmitting}>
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
              className="auth-mode-switch"
              onClick={() => {
                setAuthMode(authMode === "devToken" ? "login" : "devToken");
                setError("");
              }}
            >
              {authMode === "devToken" ? "Use email & password instead" : "Use development JWT instead"}
            </button>
          </form>

          <footer className="auth-footer">
            <span>Seccomp + rootless container isolation</span>
          </footer>
        </section>

        <aside className="auth-right">
          <AuthArtwork />
        </aside>
      </main>
    );
  }

  return (
    <div className="ide">
      <a className="skip-link" href="#main-editor">Skip to Main Editor</a>
      <header key={`hdr-${ideRevealKey}`} className="topbar panel-reveal stagger-1">
        <div className="topbar-left">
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
          {selectedWorkspace && (
            <span className="workspace-status-pill">
              <span className={`status-dot ${wsConnected ? "online" : "offline"}`} />
              {selectedWorkspace.role ?? "Active"}
            </span>
          )}
        </div>
        <div className="topbar-center">
          <button
            type="button"
            className="topbar-pill-btn"
            onClick={() => setQuickOpen(true)}
            title="Quick Open (Ctrl/Cmd+P)"
          >
            <Search size={13} strokeWidth={1.8} />
            <span className="topbar-pill-label">Search files or run command…</span>
            <kbd className="topbar-kbd">⌘P</kbd>
          </button>
        </div>
        <div className="topbar-actions">
          <div className="pane-toggle-group" role="group" aria-label="Layout panes">
            <button
              type="button"
              className={`pane-toggle-btn ${sidebarOpen ? "active" : ""}`}
              aria-pressed={sidebarOpen}
              onClick={() => setSidebarOpen((open) => !open)}
              title="Toggle Explorer"
              aria-label="Toggle Sidebar"
            >
              <PanelLeft size={14} strokeWidth={1.8} />
            </button>
            <button
              type="button"
              className={`pane-toggle-btn ${terminalOpen ? "active" : ""}`}
              aria-pressed={terminalOpen}
              onClick={() => setTerminalOpen((open) => !open)}
              title="Toggle Terminal"
              aria-label="Toggle Terminal"
            >
              <PanelBottom size={14} strokeWidth={1.8} />
            </button>
            {selectedWorkspace && (
              <button
                type="button"
                className={`pane-toggle-btn ${previewOpen ? "active" : ""}`}
                aria-pressed={previewOpen}
                onClick={() => setPreviewOpen((open) => !open)}
                title="Toggle Preview"
                aria-label="Toggle Preview"
              >
                <Eye size={14} strokeWidth={1.8} />
              </button>
            )}
          </div>
          {selectedWorkspace && (
            <button
              type="button"
              className={`quiet-button icon-text-btn ${aiOpen ? "active" : ""}`}
              aria-pressed={aiOpen}
              onClick={() => setAiOpen((open) => !open)}
            >
              <Sparkles size={13} strokeWidth={1.8} />
              AI Assistant
            </button>
          )}
          {selectedWorkspace && isOwner && (
            <button
              type="button"
              className="quiet-button icon-text-btn"
              onClick={() => setShareOpen(true)}
            >
              <Share2 size={13} strokeWidth={1.8} />
              Share
            </button>
          )}
          <span className={`connection-pill ${wsConnected ? "online" : "offline"}`}>
            {wsConnected ? "Connected" : "Offline"}
          </span>
          <button type="button" className="quiet-button icon-text-btn" onClick={disconnectSession}>
            <LogOut size={13} strokeWidth={1.8} />
            Disconnect
          </button>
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
              <div className="template-clone-box">
                <input
                  type="url"
                  aria-label="Clone from Git URL"
                  placeholder="Optional: https://github.com/user/repo.git"
                  value={cloneUrlDraft}
                  onChange={(event) => setCloneUrlDraft(event.currentTarget.value)}
                />
                {cloneUrlDraft.trim() && (
                  <input
                    type="password"
                    aria-label="Git clone PAT"
                    placeholder="Optional GitHub PAT for private repo"
                    value={clonePatDraft}
                    onChange={(event) => setClonePatDraft(event.currentTarget.value)}
                  />
                )}
              </div>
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
        <nav key={`rail-${ideRevealKey}`} className="activity-rail panel-reveal stagger-2" aria-label="Workspace navigation">
          <button
            type="button"
            className={`rail-button ${sidebarOpen && sidebarView === "explorer" ? "active" : ""}`}
            aria-label="Explorer"
            aria-pressed={sidebarOpen && sidebarView === "explorer"}
            onClick={() => {
              if (sidebarView !== "explorer") {
                setSidebarView("explorer");
                setSidebarOpen(true);
              } else {
                setSidebarOpen((open) => !open);
              }
            }}
            title="Explorer"
          >
            <Files size={18} strokeWidth={1.7} />
          </button>
          <button
            type="button"
            className="rail-button"
            aria-label="Search"
            onClick={() => setQuickOpen(true)}
            title="Search & Quick Open (Ctrl/Cmd+P)"
          >
            <Search size={18} strokeWidth={1.7} />
          </button>
          <button
            type="button"
            className={`rail-button ${sidebarOpen && sidebarView === "git" ? "active" : ""}`}
            aria-label="Source control"
            aria-pressed={sidebarOpen && sidebarView === "git"}
            onClick={() => {
              if (sidebarView !== "git") {
                setSidebarView("git");
                setSidebarOpen(true);
                void refreshGitStatus();
              } else {
                setSidebarOpen((open) => !open);
              }
            }}
            title="Source Control (Git)"
          >
            <GitBranch size={18} strokeWidth={1.7} />
          </button>
          <button
            type="button"
            className={`rail-button ${appsOpen ? "active" : ""}`}
            aria-label="Apps"
            aria-pressed={appsOpen}
            onClick={() => setAppsOpen((open) => !open)}
            title="Extensions & Developer Apps"
          >
            <Blocks size={18} strokeWidth={1.7} />
          </button>
          <button
            type="button"
            className="rail-button"
            aria-label="Templates"
            onClick={() => setCreatingWorkspace(true)}
            title="New Workspace & Templates"
          >
            <Sparkles size={18} strokeWidth={1.7} />
          </button>
          <button
            type="button"
            className="rail-button rail-bottom-btn"
            aria-label="Settings"
            onClick={() => setAppsOpen(true)}
            title="Environment & Settings"
          >
            <Settings size={18} strokeWidth={1.7} />
          </button>
        </nav>
        {sidebarOpen && (
          <section key={`side-${ideRevealKey}`} className="sidebar panel-reveal stagger-2">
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
          {(loadingWorkspaces || loadingTree) ? (
            <ExplorerSkeleton />
          ) : selectedWorkspace ? (
            sidebarView === "git" ? (
              <SourceControlPanel
                status={gitStatus}
                loading={gitLoading}
                onRefresh={() => refreshGitStatus()}
                onInit={() => runGitAction(() => api!.gitInit(selectedWorkspace.id), "Initialized Git repository")}
                onCommit={(message) =>
                  runGitAction(
                    () => api!.gitCommit(selectedWorkspace.id, { message }),
                    `Committed: ${message}`
                  )
                }
                onBranch={(name) =>
                  runGitAction(
                    () => api!.gitBranch(selectedWorkspace.id, name, true),
                    `Switched to branch ${name}`
                  )
                }
                onPush={(pat) =>
                  runGitAction(
                    () => api!.gitPush(selectedWorkspace.id, pat ? { token: pat } : {}),
                    "Pushed to remote"
                  )
                }
                onPull={(pat) =>
                  runGitAction(async () => {
                    const next = await api!.gitPull(
                      selectedWorkspace.id,
                      pat ? { token: pat } : {}
                    );
                    await refreshTree();
                    return next;
                  }, "Pulled from remote")
                }
              />
            ) : (
              <FileExplorer
                tree={tree}
                workspaceName={selectedWorkspace.name}
                activeFileId={activeTab?.id ?? null}
                onOpen={openFile}
                onCreate={(parentId, name, kind) => void createFile(parentId, name, kind)}
                onRename={(node, path, name) => void renameFile(node, path, name)}
                onDelete={(node, path) => void deleteFile(node, path)}
                onRefresh={() => void refreshTree()}
                onDropFiles={(files) => void uploadDroppedFiles(files)}
              />
            )
          ) : !loadingWorkspaces ? (
            <div className="empty-workspace">
              <p>Create a workspace to start editing.</p>
              <button className="primary-button" onClick={() => setCreatingWorkspace(true)}>
                Create workspace
              </button>
            </div>
          ) : null}
          </section>
        )}
        <main id="main-editor" className="workspace-main">
          <div className="editor-toolbar" role="toolbar" aria-label="Editor toolbar">
            <div className="editor-toolbar-left">
              {activeTab ? (
                <div className="breadcrumb-bar" aria-label="File breadcrumb">
                  <span className="breadcrumb-workspace">{selectedWorkspace?.name ?? "Workspace"}</span>
                  {activeTab.path.split("/").map((segment, index, all) => (
                    <span key={`${segment}-${index}`} className="breadcrumb-segment">
                      <span className="breadcrumb-sep">/</span>
                      <span className={index === all.length - 1 ? "breadcrumb-file" : ""}>
                        {segment}
                      </span>
                    </span>
                  ))}
                </div>
              ) : (
                <div className="breadcrumb-bar" aria-label="File breadcrumb">
                  <span className="breadcrumb-workspace">{selectedWorkspace?.name ?? "Cloud IDE"}</span>
                  <span className="breadcrumb-sep">/</span>
                  <span>Ready</span>
                </div>
              )}
            </div>
            <div className="editor-toolbar-actions">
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
                    className="run-button icon-text-btn"
                    type="button"
                    aria-label={isRunning ? "Running" : "Run"}
                    title="Run active file (Cmd/Ctrl + Enter)"
                    onClick={() => void runActiveFile()}
                    disabled={
                      isRunning ||
                      (execTarget === "container" &&
                        !wsConnected &&
                        !browserLanguageForFile(activeTab.name))
                    }
                  >
                    <Play size={12} strokeWidth={2.2} fill="currentColor" />
                    {isRunning ? "Running..." : "Run"}
                    <kbd className="run-kbd" aria-hidden="true">⌘↵</kbd>
                  </button>
                  {isRunning && (
                    <button
                      type="button"
                      className="quiet-button icon-text-btn"
                      onClick={() => setIsRunning(false)}
                      title="Stop execution"
                    >
                      <Square size={12} strokeWidth={2} />
                      Stop
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                className="quiet-button icon-text-btn"
                onClick={() => {
                  setTerminalOpen(true);
                  setBottomPanel("debug");
                }}
                title="Open Debug Console"
              >
                <Bug size={13} strokeWidth={1.8} />
                Debug
              </button>
              {selectedWorkspace && (
                <button
                  className={`collab-button icon-text-btn ${previewOpen ? "active" : ""}`}
                  type="button"
                  aria-pressed={previewOpen}
                  onClick={() => setPreviewOpen((open) => !open)}
                >
                  <Eye size={13} strokeWidth={1.8} />
                  Preview
                </button>
              )}
              {activeTab?.editable && (
                <button
                  className={`collab-button icon-text-btn ${collaborating ? "active" : ""}`}
                  type="button"
                  aria-pressed={collaborating}
                  onClick={() => setCollaborating((current) => !current)}
                >
                  <Users size={13} strokeWidth={1.8} />
                  {collaborating ? `Live Sync (${peerCount})` : "Collaborate"}
                </button>
              )}
              {activeTab?.editable && (
                <button
                  className="save-button icon-text-btn"
                  type="button"
                  onClick={() => void saveTab(activeTab)}
                  disabled={!isTabDirty(activeTab)}
                >
                  <Save size={13} strokeWidth={1.8} />
                  Save
                </button>
              )}
            </div>
          </div>

          <section key={`ed-${ideRevealKey}`} className="editor-area panel-reveal stagger-3" aria-label="Code editor">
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
                    <FileIcon name={tab.name} />
                    <span className="tab-label">{tab.name}</span>
                    {isTabDirty(tab) && <span className="tab-dirty-dot" aria-hidden="true" />}
                  </button>
                  <button
                    className="tab-close"
                    type="button"
                    aria-label={`Close ${tab.name}`}
                    onClick={() => closeTab(tab)}
                  >
                    <X size={12} strokeWidth={1.8} />
                  </button>
                </div>
              ))}
            </div>
            <div className={`editor-split ${previewOpen || appsOpen ? "with-preview" : ""}`}>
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
                      theme="futuristic-obsidian"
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
                        minimap: { enabled: true },
                        fontSize: 13.5,
                        fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
                        automaticLayout: true,
                        scrollBeyondLastLine: false,
                        padding: { top: 14 },
                        readOnly: !activeTab.editable,
                        autoClosingBrackets: "always",
                        autoClosingQuotes: "always",
                        tabCompletion: "on",
                        suggestOnTriggerCharacters: true,
                        quickSuggestions: { other: true, comments: false, strings: true },
                        inlineSuggest: { enabled: aiAutocompleteEnabled, mode: "subwordSmart" },
                        formatOnPaste: true
                      }}
                    />
                  </>
                ) : (loadingWorkspaces || loadingTree) ? (
                  <EditorSkeletonAndRingLoader />
                ) : (
                  <div className="welcome-panel">
                    <div className="welcome-mark">C</div>
                    <h1>{selectedWorkspace ? selectedWorkspace.name : "Cloud IDE"}</h1>
                    <p>Select a file from the Explorer or jump directly with Quick Open.</p>
                    <div className="welcome-shortcuts">
                      <button type="button" className="welcome-action-btn" onClick={() => setQuickOpen(true)}>
                        <Search size={13} strokeWidth={1.8} />
                        Open File
                        <kbd>⌘P</kbd>
                      </button>
                      <button type="button" className="welcome-action-btn" onClick={() => setCreatingWorkspace(true)}>
                        <Sparkles size={13} strokeWidth={1.8} />
                        New Workspace
                        <kbd>+</kbd>
                      </button>
                      <div className="welcome-shortcut-row">
                        <span>Save File</span>
                        <kbd>⌘S</kbd>
                      </div>
                      <div className="welcome-shortcut-row">
                        <span>Run Active File</span>
                        <kbd>⌘↵</kbd>
                      </div>
                    </div>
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
                      key={`${validatedPreviewPort}-${previewNonce}-${activeTab && /\.html?$/i.test(activeTab.name) ? activeTab.path : ""}`}
                      title="Live web preview"
                      className="preview-iframe"
                      sandbox="allow-scripts allow-forms allow-same-origin"
                      src={`/api/workspaces/${encodeURIComponent(selectedWorkspace.id)}/preview/${validatedPreviewPort}/?token=${encodeURIComponent(token)}${
                        activeTab && /\.html?$/i.test(activeTab.name)
                          ? `&entry=${encodeURIComponent(activeTab.path)}`
                          : ""
                      }`}
                    />
                ) : (
                  <div className="error-banner" role="alert">
                    Preview port must be between 3000 and 9999.
                  </div>
                )}
              </section>
            )}
            {appsOpen && (
              <AppsDock
                workspaceId={selectedWorkspaceId}
                token={token}
                api={api}
                activeTabName={activeTab?.name ?? null}
                activeTabContent={activeTab?.content ?? null}
                onRefreshTree={refreshTree}
                onClose={() => setAppsOpen(false)}
              />
            )}
            {aiOpen && (
              <AiAssistantPanel
                workspaceId={selectedWorkspaceId}
                api={api}
                activeFile={
                  activeTab
                    ? {
                        path: activeTab.path,
                        language: detectLanguage(activeTab.name),
                        content: activeTab.content
                      }
                    : null
                }
                workspaceFiles={flattenFilePaths(tree)}
                byokOverride={byokOverride}
                onUpdateByok={setByokOverride}
                onApplyEdit={async (edit: AiProposedEditDto) => {
                  await uploadDroppedFiles([{ relativePath: edit.path, content: edit.content }]);
                }}
                onRunCommand={(cmd) => {
                  setTerminalOpen(true);
                  setBottomPanel("terminal");
                  sendWsMessage({ type: "terminal:input", data: `${cmd}\r` });
                }}
                onClose={() => setAiOpen(false)}
              />
            )}
          </div>
          </section>
          <QuickOpenModal
            open={quickOpen}
            tree={tree}
            commands={paletteCommands}
            onClose={() => setQuickOpen(false)}
            onSelect={(node, path) => void openFile(node, path)}
          />
          {terminalOpen && (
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
              onClosePanel={() => setTerminalOpen(false)}
            />
          )}
        </main>
      </div>
      <footer key={`ftr-${ideRevealKey}`} role="contentinfo" className="statusbar panel-reveal stagger-4">
        <div className="statusbar-left">
          <span>{activeTab?.path ?? selectedWorkspace?.name ?? "No file open"}</span>
          {gitStatus?.initialized && gitStatus.branch && (
            <span className="git-branch-badge">⑂ {gitStatus.branch}</span>
          )}
          <span className="status-diag">0 errors, 0 warnings</span>
          {saveMessage && <span aria-live="polite">{saveMessage}</span>}
          {error && <span className="status-error" role="alert">{error}</span>}
          {notice && !error && <span className="status-notice" role="status">{notice}</span>}
          <span className="visually-hidden" aria-live="polite">{srAnnouncement}</span>
        </div>
        <div className="statusbar-right">
          {activeTab && (
            <>
              <span>Ln {cursorPos.line}, Col {cursorPos.col}</span>
              <span>Spaces: 2</span>
              <span>UTF-8</span>
              <span>{detectLanguage(activeTab.name)}</span>
            </>
          )}
          <button
            type="button"
            className={`status-toggle-btn ${aiStatus.state === "error" ? "ai-error" : aiStatus.state === "ready" ? "ai-ready" : ""}`}
            title={aiStatus.detail ?? "Toggle AI inline ghost-text autocomplete"}
            onClick={() => setAiAutocompleteEnabled((enabled) => !enabled)}
          >
            {!aiAutocompleteEnabled
              ? "AI Autocomplete: Off"
              : aiStatus.state === "suggesting"
                ? "AI: Suggesting..."
                : aiStatus.state === "ready"
                  ? "AI: Ready (Tab)"
                  : aiStatus.state === "error"
                    ? "AI: Error"
                    : "AI Autocomplete: On"}
          </button>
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
          <button
            type="button"
            className="status-toggle-btn icon-text-btn"
            title="Keyboard Shortcuts (Cmd/Ctrl + /)"
            onClick={() => setShortcutsOpen(true)}
          >
            <Keyboard size={11} strokeWidth={1.8} />
            Shortcuts (?)
          </button>
          <span>{wsConnected ? "Online" : "Offline"}</span>
        </div>
      </footer>
      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <WorkspaceProvisioningOverlay
        open={provisioning.open}
        ready={provisioning.ready}
        workspaceLabel={provisioning.label}
        onComplete={() => setProvisioning({ open: false, ready: false, label: "" })}
      />
      {stagingOpen && !provisioning.open && (
        <div className="staging-screen" role="status" aria-label="Setting up your space">
          <div className="brand-ring-loader">
            <div className="brand-ring-arc" />
            <div className="brand-ring-core">
              <span className="brand-ring-glyph">C</span>
            </div>
          </div>
          <h2 className="staging-title">Setting up your space...</h2>
          <p className="staging-subtitle">
            {stagingSubIndex === 0
              ? "Initializing container sandbox..."
              : "Syncing workspace files..."}
          </p>
        </div>
      )}
    </div>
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

function flattenFilePaths(nodes: FileTreeDto[], prefix = ""): string[] {
  const paths: string[] = [];
  for (const node of nodes) {
    const path = prefix ? `${prefix}/${node.name}` : node.name;
    if (node.kind === "file") {
      paths.push(path);
    } else {
      paths.push(...flattenFilePaths(node.children, path));
    }
  }
  return paths;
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
