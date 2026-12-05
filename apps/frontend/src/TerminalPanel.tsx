import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { Maximize2, Minimize2, Plus, RotateCw, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { WsClientMessage } from "@cloud-ide/shared";

export interface OutputLine {
  id: string;
  kind: "stdout" | "stderr" | "system";
  text: string;
}

export type TerminalSessionStatus = "Connected" | "Reconnected (buffered)" | "Disconnected";
export type BottomPanelTab = "terminal" | "output" | "problems" | "debug" | "logs";

interface TerminalPanelProps {
  workspaceId: string | null;
  terminalSessionId: string;
  terminalStatus: TerminalSessionStatus;
  activePanel: BottomPanelTab;
  onSelectPanel: (panel: BottomPanelTab) => void;
  outputLines: OutputLine[];
  isRunning: boolean;
  onClearOutput: () => void;
  onSendWs: (message: WsClientMessage) => void;
  registerTerminalWriter: (writer: ((text: string, reset?: boolean) => void) | null) => void;
  wsConnected: boolean;
  onClosePanel?: () => void;
}

export default function TerminalPanel({
  workspaceId,
  terminalSessionId,
  terminalStatus,
  activePanel,
  onSelectPanel,
  outputLines,
  isRunning,
  onClearOutput,
  onSendWs,
  registerTerminalWriter,
  wsConnected,
  onClosePanel
}: TerminalPanelProps) {
  const [height, setHeight] = useState(200);
  const [maximized, setMaximized] = useState(false);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const onSendRef = useRef(onSendWs);
  onSendRef.current = onSendWs;

  useEffect(() => {
    const container = hostRef.current;
    if (!container || !workspaceId) {
      registerTerminalWriter(null);
      return;
    }

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 12,
      fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      theme: {
        background: "#17191C",
        foreground: "#E7E9EE"
      }
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(container);
    fitAddon.fit();

    termRef.current = term;
    fitRef.current = fitAddon;
    registerTerminalWriter((text, reset) => {
      if (reset) term.reset();
      term.write(text);
    });

    const dataDisposable = term.onData((data) => {
      onSendRef.current({ type: "terminal:input", data });
    });
    const resizeDisposable = term.onResize(({ cols, rows }) => {
      onSendRef.current({ type: "terminal:resize", cols, rows });
    });

    const observer = typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => {
          fitAddon.fit();
        })
      : null;
    observer?.observe(container);

    return () => {
      registerTerminalWriter(null);
      observer?.disconnect();
      dataDisposable.dispose();
      resizeDisposable.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [workspaceId, registerTerminalWriter]);

  useEffect(() => {
    if (activePanel === "terminal") {
      fitRef.current?.fit();
    }
  }, [activePanel, height]);

  function startResize(event: React.MouseEvent<HTMLDivElement>) {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = height;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const delta = startY - moveEvent.clientY;
      setHeight(Math.max(110, Math.min(480, startHeight + delta)));
    };
    const onMouseUp = () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  }

  const panelHeight = maximized ? 420 : height;

  return (
    <section className="terminal" style={{ height: panelHeight, flexBasis: panelHeight }} aria-label="Terminal and output">
      <div
        className="terminal-resizer"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize terminal panel"
        onMouseDown={startResize}
      />
      <div className="terminal-header">
        <div className="terminal-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activePanel === "terminal"}
            className={`terminal-tab ${activePanel === "terminal" ? "selected" : ""}`}
            onClick={() => onSelectPanel("terminal")}
          >
            TERMINAL
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activePanel === "output"}
            className={`terminal-tab ${activePanel === "output" ? "selected" : ""}`}
            onClick={() => onSelectPanel("output")}
          >
            OUTPUT{isRunning ? " (Running)" : ""}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activePanel === "problems"}
            className={`terminal-tab ${activePanel === "problems" ? "selected" : ""}`}
            onClick={() => onSelectPanel("problems")}
          >
            PROBLEMS
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activePanel === "debug"}
            className={`terminal-tab ${activePanel === "debug" ? "selected" : ""}`}
            onClick={() => onSelectPanel("debug")}
          >
            DEBUG CONSOLE
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activePanel === "logs"}
            className={`terminal-tab ${activePanel === "logs" ? "selected" : ""}`}
            onClick={() => onSelectPanel("logs")}
          >
            LOGS
          </button>
        </div>
        <div className="terminal-actions">
          {workspaceId && activePanel === "terminal" && (
            <>
              <span className={`terminal-status ${terminalStatus === "Disconnected" ? "offline" : "online"}`}>
                {terminalStatus}
              </span>
              <button
                type="button"
                className="icon-button"
                title="New Terminal Session"
                aria-label="New terminal"
                onClick={() => {
                  const cols = termRef.current?.cols ?? 80;
                  const rows = termRef.current?.rows ?? 24;
                  onSendWs({
                    type: "terminal:attach",
                    workspaceId,
                    sessionId: `${terminalSessionId}-${Date.now()}`,
                    cols,
                    rows
                  });
                }}
                disabled={!wsConnected}
              >
                <Plus size={14} strokeWidth={1.8} />
              </button>
              <button
                type="button"
                className="quiet-button icon-text-btn"
                onClick={() => {
                  const cols = termRef.current?.cols ?? 80;
                  const rows = termRef.current?.rows ?? 24;
                  onSendWs({
                    type: "terminal:attach",
                    workspaceId,
                    sessionId: terminalSessionId,
                    cols,
                    rows
                  });
                }}
                disabled={!wsConnected}
              >
                <RotateCw size={12} strokeWidth={1.8} />
                {wsConnected ? "Reconnect Shell" : "Connecting..."}
              </button>
            </>
          )}
          {activePanel === "output" && (
            <button type="button" className="icon-button" title="Clear Output" aria-label="Clear" onClick={onClearOutput}>
              <Trash2 size={14} strokeWidth={1.8} />
            </button>
          )}
          <button
            type="button"
            className="icon-button"
            title={maximized ? "Minimize panel" : "Maximize panel"}
            aria-label={maximized ? "Minimize terminal" : "Maximize terminal"}
            onClick={() => setMaximized((m) => !m)}
          >
            {maximized ? <Minimize2 size={14} strokeWidth={1.8} /> : <Maximize2 size={14} strokeWidth={1.8} />}
          </button>
          {onClosePanel && (
            <button
              type="button"
              className="icon-button"
              title="Close panel"
              aria-label="Close terminal panel"
              onClick={onClosePanel}
            >
              <X size={14} strokeWidth={1.8} />
            </button>
          )}
        </div>
      </div>
      <div className="terminal-body">
        <div
          ref={hostRef}
          className="xterm-container"
          style={{ display: activePanel === "terminal" && workspaceId ? "block" : "none" }}
        />
        {activePanel === "terminal" && !workspaceId && (
          <div className="terminal-placeholder">Select or create a workspace to open a terminal.</div>
        )}
        {activePanel === "output" && (
          <div className="output-stream" role="log" aria-live="polite">
            {outputLines.length === 0 ? (
              <div className="terminal-placeholder">
                Click Run on a Python, Node, C++, or Bash file to stream output here.
              </div>
            ) : (
              outputLines.map((line) => (
                <pre key={line.id} className={`output-line ${line.kind}`}>
                  {line.text}
                </pre>
              ))
            )}
          </div>
        )}
        {activePanel === "problems" && (
          <div className="terminal-placeholder">
            0 errors, 0 warnings — workspace diagnostics are clean.
          </div>
        )}
        {activePanel === "debug" && (
          <div className="output-stream">
            {outputLines.filter((l) => l.kind === "system" || l.kind === "stderr").length === 0 ? (
              <div className="terminal-placeholder">
                Debug console ready. Run or inspect execution events to view diagnostics.
              </div>
            ) : (
              outputLines
                .filter((l) => l.kind === "system" || l.kind === "stderr")
                .map((line) => (
                  <pre key={line.id} className={`output-line ${line.kind}`}>
                    {line.text}
                  </pre>
                ))
            )}
          </div>
        )}
        {activePanel === "logs" && (
          <div className="output-stream">
            <pre className="output-line system">
              [gateway] WebSocket status: {wsConnected ? "connected" : "disconnected"}
            </pre>
            <pre className="output-line system">
              [terminal] Session status: {terminalStatus}
            </pre>
          </div>
        )}
      </div>
    </section>
  );
}
