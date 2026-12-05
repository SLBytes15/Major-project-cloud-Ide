import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { ApiClient } from "./api.js";

export type AppDockTab = "api" | "env" | "markdown";

interface AppsDockProps {
  workspaceId: string | null;
  token: string;
  api: ApiClient | null;
  activeTabName: string | null;
  activeTabContent: string | null;
  onRefreshTree: () => Promise<unknown>;
  onClose: () => void;
}

interface EnvEntry {
  id: string;
  key: string;
  value: string;
  revealed: boolean;
}

export function resolveApiClientUrl(rawUrl: string, workspaceId: string | null): string {
  const trimmed = rawUrl.trim();
  const localMatch = trimmed.match(/^https?:\/\/(?:localhost|127\.0\.0\.1):(\d{4})(\/.*)?$/i);
  if (localMatch && workspaceId) {
    const port = Number.parseInt(localMatch[1]!, 10);
    if (port >= 3000 && port <= 9999) {
      const rest = localMatch[2] ?? "/";
      return `/api/workspaces/${encodeURIComponent(workspaceId)}/preview/${port}${rest}`;
    }
  }
  return trimmed;
}

export function parseEnvContent(content: string): EnvEntry[] {
  const entries: EnvEntry[] = [];
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const value = trimmed.slice(eqIdx + 1).trim();
    entries.push({
      id: `${key}-${entries.length}`,
      key,
      value,
      revealed: false
    });
  }
  return entries;
}

export function serializeEnvEntries(entries: EnvEntry[]): string {
  return entries
    .filter((entry) => entry.key.trim().length > 0)
    .map((entry) => `${entry.key.trim()}=${entry.value}`)
    .join("\n")
    .concat("\n");
}

export default function AppsDock({
  workspaceId,
  token,
  api,
  activeTabName,
  activeTabContent,
  onRefreshTree,
  onClose
}: AppsDockProps) {
  const [activeApp, setActiveApp] = useState<AppDockTab>("api");

  // REST API Client state
  const [method, setMethod] = useState<"GET" | "POST" | "PUT" | "PATCH" | "DELETE">("GET");
  const [requestUrl, setRequestUrl] = useState("http://localhost:3000/");
  const [headersJson, setHeadersJson] = useState('{\n  "Accept": "application/json"\n}');
  const [bodyJson, setBodyJson] = useState('{\n  "hello": "world"\n}');
  const [apiSending, setApiSending] = useState(false);
  const [apiResponse, setApiResponse] = useState<{
    status: number;
    durationMs: number;
    body: string;
  } | null>(null);
  const [apiError, setApiError] = useState("");

  // Env & Secrets Manager state
  const [envEntries, setEnvEntries] = useState<EnvEntry[]>([]);
  const [envExists, setEnvExists] = useState(false);
  const [envStatus, setEnvStatus] = useState("");

  // Markdown Studio state
  const [scratchMarkdown, setScratchMarkdown] = useState(
    "# Cloud IDE Markdown Studio\n\nEdit any `.md` file or type here to preview.\n\n```ts\nconsole.log('Hello from Markdown Studio');\n```"
  );

  const markdownSource = useMemo(() => {
    if (activeTabName && /\.md$/i.test(activeTabName) && activeTabContent !== null) {
      return activeTabContent;
    }
    return scratchMarkdown;
  }, [activeTabContent, activeTabName, scratchMarkdown]);

  useEffect(() => {
    if (activeApp !== "env" || !api || !workspaceId) return;
    let cancelled = false;
    setEnvStatus("Loading .env...");
    void api
      .getFileContent(workspaceId, ".env")
      .then((file) => {
        if (cancelled) return;
        setEnvExists(true);
        setEnvEntries(parseEnvContent(file.content));
        setEnvStatus("");
      })
      .catch(() => {
        if (cancelled) return;
        setEnvExists(false);
        setEnvEntries([]);
        setEnvStatus("No .env file yet — add variables and click Save .env.");
      });
    return () => {
      cancelled = true;
    };
  }, [activeApp, api, workspaceId]);

  async function sendRestRequest() {
    setApiError("");
    setApiSending(true);
    const started = performance.now();
    try {
      let parsedHeaders: Record<string, string> = {};
      if (headersJson.trim()) {
        parsedHeaders = JSON.parse(headersJson) as Record<string, string>;
      }
      const targetUrl = resolveApiClientUrl(requestUrl, workspaceId);
      const isInternalPreview = targetUrl.startsWith("/api/");
      const res = await fetch(targetUrl, {
        method,
        headers: {
          ...parsedHeaders,
          ...(isInternalPreview ? { Authorization: `Bearer ${token}` } : {}),
          ...(method !== "GET" && method !== "DELETE" && bodyJson.trim()
            ? { "Content-Type": "application/json" }
            : {})
        },
        ...(method !== "GET" && method !== "DELETE" && bodyJson.trim()
          ? { body: bodyJson }
          : {})
      });
      const rawText = await res.text();
      let formatted = rawText;
      try {
        formatted = JSON.stringify(JSON.parse(rawText), null, 2);
      } catch {
        // Keep raw text when response is not JSON
      }
      setApiResponse({
        status: res.status,
        durationMs: Math.round(performance.now() - started),
        body: formatted
      });
    } catch (cause) {
      setApiError(cause instanceof Error ? cause.message : "Request failed");
    } finally {
      setApiSending(false);
    }
  }

  async function saveEnvFile() {
    if (!api || !workspaceId) return;
    setEnvStatus("Saving .env...");
    const content = serializeEnvEntries(envEntries);
    try {
      if (envExists) {
        await api.saveFile(workspaceId, ".env", content);
      } else {
        await api.createFile(workspaceId, null, ".env", "file", content);
        setEnvExists(true);
        await onRefreshTree();
      }
      setEnvStatus("Saved .env");
    } catch (cause) {
      setEnvStatus(cause instanceof Error ? cause.message : "Failed to save .env");
    }
  }

  return (
    <section className="apps-dock" aria-label="Developer apps dock">
      <div className="apps-dock-header">
        <div className="apps-dock-tabs" role="tablist" aria-label="Integrated developer apps">
          <button
            type="button"
            role="tab"
            aria-selected={activeApp === "api"}
            className={`apps-dock-tab ${activeApp === "api" ? "active" : ""}`}
            onClick={() => setActiveApp("api")}
          >
            REST API
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeApp === "env"}
            className={`apps-dock-tab ${activeApp === "env" ? "active" : ""}`}
            onClick={() => setActiveApp("env")}
          >
            .env Secrets
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeApp === "markdown"}
            className={`apps-dock-tab ${activeApp === "markdown" ? "active" : ""}`}
            onClick={() => setActiveApp("markdown")}
          >
            Markdown
          </button>
        </div>
        <button type="button" className="quiet-button" onClick={onClose} aria-label="Close apps dock">
          ×
        </button>
      </div>

      {activeApp === "api" && (
        <div className="apps-dock-body">
          <div className="api-preset-row">
            <span>Presets:</span>
            {[3000, 5000, 8000].map((port) => (
              <button
                key={port}
                type="button"
                className="quiet-button"
                onClick={() => setRequestUrl(`http://localhost:${port}/`)}
              >
                :{port}
              </button>
            ))}
          </div>
          <div className="api-url-row">
            <select
              aria-label="HTTP method"
              value={method}
              onChange={(event) =>
                setMethod(event.currentTarget.value as "GET" | "POST" | "PUT" | "PATCH" | "DELETE")
              }
            >
              <option value="GET">GET</option>
              <option value="POST">POST</option>
              <option value="PUT">PUT</option>
              <option value="PATCH">PATCH</option>
              <option value="DELETE">DELETE</option>
            </select>
            <input
              type="text"
              aria-label="Request URL"
              value={requestUrl}
              onChange={(event) => setRequestUrl(event.currentTarget.value)}
            />
            <button
              type="button"
              className="primary-button"
              disabled={apiSending}
              onClick={() => void sendRestRequest()}
            >
              {apiSending ? "Sending..." : "Send"}
            </button>
          </div>
          <label className="apps-field-label">
            Headers (JSON)
            <textarea
              className="apps-code-textarea"
              rows={3}
              value={headersJson}
              onChange={(event) => setHeadersJson(event.currentTarget.value)}
            />
          </label>
          {method !== "GET" && method !== "DELETE" && (
            <label className="apps-field-label">
              Body (JSON)
              <textarea
                className="apps-code-textarea"
                rows={4}
                value={bodyJson}
                onChange={(event) => setBodyJson(event.currentTarget.value)}
              />
            </label>
          )}
          {apiError && <div className="error-banner" role="alert">{apiError}</div>}
          {apiResponse && (
            <div className="api-response-box">
              <div className="api-response-meta">
                <span className={`api-status-badge ${apiResponse.status < 400 ? "ok" : "err"}`}>
                  HTTP {apiResponse.status}
                </span>
                <span>{apiResponse.durationMs} ms</span>
              </div>
              <pre className="api-response-pre">{apiResponse.body}</pre>
            </div>
          )}
        </div>
      )}

      {activeApp === "env" && (
        <div className="apps-dock-body">
          <div className="env-toolbar">
            <button
              type="button"
              className="quiet-button"
              onClick={() =>
                setEnvEntries((current) => [
                  ...current,
                  { id: `new-${Date.now()}`, key: "", value: "", revealed: true }
                ])
              }
            >
              + Add Variable
            </button>
            <button
              type="button"
              className="primary-button"
              disabled={!workspaceId}
              onClick={() => void saveEnvFile()}
            >
              Save .env
            </button>
          </div>
          {envStatus && <div className="sc-muted">{envStatus}</div>}
          <div className="env-list">
            {envEntries.map((entry) => (
              <div key={entry.id} className="env-row">
                <input
                  type="text"
                  aria-label="Variable key"
                  placeholder="KEY"
                  value={entry.key}
                  onChange={(event) => {
                    const nextKey = event.currentTarget.value;
                    setEnvEntries((curr) =>
                      curr.map((item) => (item.id === entry.id ? { ...item, key: nextKey } : item))
                    );
                  }}
                />
                <input
                  type={entry.revealed ? "text" : "password"}
                  aria-label="Variable value"
                  placeholder="value"
                  value={entry.value}
                  onChange={(event) => {
                    const nextVal = event.currentTarget.value;
                    setEnvEntries((curr) =>
                      curr.map((item) => (item.id === entry.id ? { ...item, value: nextVal } : item))
                    );
                  }}
                />
                <button
                  type="button"
                  className="quiet-button"
                  onClick={() =>
                    setEnvEntries((curr) =>
                      curr.map((item) =>
                        item.id === entry.id ? { ...item, revealed: !item.revealed } : item
                      )
                    )
                  }
                >
                  {entry.revealed ? "Hide" : "Show"}
                </button>
                <button
                  type="button"
                  className="quiet-button"
                  aria-label="Remove variable"
                  onClick={() =>
                    setEnvEntries((curr) => curr.filter((item) => item.id !== entry.id))
                  }
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeApp === "markdown" && (
        <div className="apps-dock-body">
          {(!activeTabName || !/\.md$/i.test(activeTabName)) && (
            <textarea
              className="apps-code-textarea"
              aria-label="Markdown source"
              rows={6}
              value={scratchMarkdown}
              onChange={(event) => setScratchMarkdown(event.currentTarget.value)}
            />
          )}
          <div className="markdown-preview" aria-label="Markdown rendered preview">
            {renderSimpleMarkdown(markdownSource)}
          </div>
        </div>
      )}
    </section>
  );
}

function renderSimpleMarkdown(source: string): ReactNode[] {
  const lines = source.split(/\r?\n/);
  const nodes: ReactNode[] = [];
  let inCodeBlock = false;
  let codeLang = "";
  let codeLines: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line.startsWith("```")) {
      if (!inCodeBlock) {
        inCodeBlock = true;
        codeLang = line.slice(3).trim();
        codeLines = [];
      } else {
        nodes.push(
          <pre key={`code-${i}`} className="md-code-block" data-lang={codeLang}>
            <code>{codeLines.join("\n")}</code>
          </pre>
        );
        inCodeBlock = false;
        codeLang = "";
        codeLines = [];
      }
      continue;
    }

    if (inCodeBlock) {
      codeLines.push(line);
      continue;
    }

    if (line.startsWith("### ")) {
      nodes.push(<h3 key={i}>{line.slice(4)}</h3>);
    } else if (line.startsWith("## ")) {
      nodes.push(<h2 key={i}>{line.slice(3)}</h2>);
    } else if (line.startsWith("# ")) {
      nodes.push(<h1 key={i}>{line.slice(2)}</h1>);
    } else if (line.startsWith("> ")) {
      nodes.push(<blockquote key={i}>{line.slice(2)}</blockquote>);
    } else if (line.startsWith("- ") || line.startsWith("* ")) {
      nodes.push(<li key={i}>{line.slice(2)}</li>);
    } else if (line.trim() === "") {
      nodes.push(<div key={i} className="md-spacer" />);
    } else {
      nodes.push(<p key={i}>{line}</p>);
    }
  }

  return nodes;
}
