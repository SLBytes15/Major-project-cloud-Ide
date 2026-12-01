import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef, useState } from "react";
import type { WsClientMessage } from "@cloud-ide/shared";

export interface OutputLine {
  id: string;
  kind: "stdout" | "stderr" | "system";
  text: string;
}

export type TerminalSessionStatus = "Connected" | "Reconnected (buffered)" | "Disconnected";

interface TerminalPanelProps {
  workspaceId: string | null;
  terminalSessionId: string;
  terminalStatus: TerminalSessionStatus;
  activePanel: "terminal" | "output";
  onSelectPanel: (panel: "terminal" | "output") => void;
  outputLines: OutputLine[];
  isRunning: boolean;
  onClearOutput: () => void;
  onSendWs: (message: WsClientMessage) => void;
  registerTerminalWriter: (writer: ((text: string, reset?: boolean) => void) | null) => void;
  wsConnected: boolean;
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
  wsConnected
}: TerminalPanelProps) {
  const [height, setHeight] = useState(200);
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
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      theme: {
        background: "#17191e",
        foreground: "#d7dce5"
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

  return (
    <section className="terminal" style={{ height, flexBasis: height }} aria-label="Terminal and output">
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
        </div>
        <div className="terminal-actions">
          {workspaceId && activePanel === "terminal" && (
            <>
              <span className={`terminal-status ${terminalStatus === "Disconnected" ? "offline" : "online"}`}>
                {terminalStatus}
              </span>
              <button
                type="button"
                className="quiet-button"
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
                {wsConnected ? "Reconnect Shell" : "Connecting..."}
              </button>
            </>
          )}
          {activePanel === "output" && (
            <button type="button" className="quiet-button" onClick={onClearOutput}>
              Clear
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
      </div>
    </section>
  );
}
