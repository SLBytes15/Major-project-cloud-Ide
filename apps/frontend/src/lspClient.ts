import type * as Monaco from "monaco-editor";

export type RemoteLspLanguage = "typescript" | "javascript" | "python";

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
}

export interface LspBridge {
  didChange(text: string): void;
  dispose(): void;
}

export function lspLanguageForEditor(language: string): RemoteLspLanguage | null {
  if (language === "typescript" || language === "javascript" || language === "python") {
    return language;
  }
  return null;
}

export function createLspBridge(params: {
  monaco: typeof Monaco;
  model: Monaco.editor.ITextModel;
  workspaceId: string;
  filePath: string;
  language: RemoteLspLanguage;
  token: string;
}): LspBridge {
  if (typeof WebSocket === "undefined") {
    return { didChange() {}, dispose() {} };
  }

  const { monaco, model, workspaceId, filePath, language, token } = params;
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const url = `${protocol}//${window.location.host}/api/lsp?workspaceId=${encodeURIComponent(workspaceId)}&language=${encodeURIComponent(language)}&token=${encodeURIComponent(token)}`;
  const documentUri = `file:///workspace/${filePath}`;

  const ws = new WebSocket(url);
  const pending = new Map<number, PendingRequest>();
  let nextId = 1;
  let version = 1;
  let initialized = false;
  let disposed = false;

  const sendRequest = (method: string, reqParams: unknown): Promise<unknown> => {
    if (disposed || ws.readyState !== WebSocket.OPEN) {
      return Promise.resolve(null);
    }
    const id = nextId++;
    ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params: reqParams }));
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          resolve(null);
        }
      }, 3000);
    });
  };

  const sendNotification = (method: string, notifParams: unknown) => {
    if (disposed || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ jsonrpc: "2.0", method, params: notifParams }));
  };

  ws.onopen = () => {
    void sendRequest("initialize", {
      processId: null,
      rootUri: "file:///workspace",
      capabilities: {
        textDocument: {
          completion: { completionItem: { snippetSupport: false } },
          hover: { contentFormat: ["markdown", "plaintext"] },
          publishDiagnostics: {}
        }
      }
    }).then(() => {
      if (disposed) return;
      initialized = true;
      sendNotification("initialized", {});
      sendNotification("textDocument/didOpen", {
        textDocument: {
          uri: documentUri,
          languageId: language,
          version,
          text: model.getValue()
        }
      });
    });
  };

  ws.onmessage = (event) => {
    let msg: {
      id?: number;
      result?: unknown;
      error?: { message?: string };
      method?: string;
      params?: {
        uri?: string;
        diagnostics?: Array<{
          range: {
            start: { line: number; character: number };
            end: { line: number; character: number };
          };
          severity?: number;
          message: string;
        }>;
      };
    };
    try {
      msg = JSON.parse(String(event.data));
    } catch {
      return;
    }

    if (typeof msg.id === "number" && pending.has(msg.id)) {
      const req = pending.get(msg.id)!;
      pending.delete(msg.id);
      if (msg.error) req.reject(new Error(msg.error.message ?? "LSP error"));
      else req.resolve(msg.result);
      return;
    }

    if (msg.method === "textDocument/publishDiagnostics" && msg.params?.diagnostics) {
      const markers: Monaco.editor.IMarkerData[] = msg.params.diagnostics.map((d) => ({
        severity:
          d.severity === 1
            ? monaco.MarkerSeverity.Error
            : d.severity === 2
              ? monaco.MarkerSeverity.Warning
              : monaco.MarkerSeverity.Info,
        message: d.message,
        startLineNumber: d.range.start.line + 1,
        startColumn: d.range.start.character + 1,
        endLineNumber: d.range.end.line + 1,
        endColumn: d.range.end.character + 1
      }));
      monaco.editor.setModelMarkers(model, "remote-lsp", markers);
    }
  };

  const completionDisposable = monaco.languages.registerCompletionItemProvider(language, {
    provideCompletionItems: async (targetModel, position) => {
      if (targetModel !== model || !initialized) return { suggestions: [] };
      const result = (await sendRequest("textDocument/completion", {
        textDocument: { uri: documentUri },
        position: { line: position.lineNumber - 1, character: position.column - 1 }
      })) as { items?: Array<{ label: string; detail?: string }> } | Array<{ label: string; detail?: string }> | null;

      const items = Array.isArray(result) ? result : result?.items ?? [];
      const word = targetModel.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn
      };

      return {
        suggestions: items.map((item) => ({
          label: item.label,
          kind: monaco.languages.CompletionItemKind.Text,
          insertText: item.label,
          ...(item.detail !== undefined ? { detail: item.detail } : {}),
          range
        }))
      };
    }
  });

  const hoverDisposable = monaco.languages.registerHoverProvider(language, {
    provideHover: async (targetModel, position) => {
      if (targetModel !== model || !initialized) return null;
      const result = (await sendRequest("textDocument/hover", {
        textDocument: { uri: documentUri },
        position: { line: position.lineNumber - 1, character: position.column - 1 }
      })) as { contents?: string | { value: string } | Array<string | { value: string }> } | null;

      if (!result?.contents) return null;
      const contents = Array.isArray(result.contents)
        ? result.contents.map((c) => ({ value: typeof c === "string" ? c : c.value }))
        : [{ value: typeof result.contents === "string" ? result.contents : result.contents.value }];

      return { contents };
    }
  });

  return {
    didChange(text: string) {
      if (!initialized || disposed) return;
      version += 1;
      sendNotification("textDocument/didChange", {
        textDocument: { uri: documentUri, version },
        contentChanges: [{ text }]
      });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      completionDisposable.dispose();
      hoverDisposable.dispose();
      monaco.editor.setModelMarkers(model, "remote-lsp", []);
      sendNotification("textDocument/didClose", {
        textDocument: { uri: documentUri }
      });
      ws.close();
      pending.clear();
    }
  };
}
