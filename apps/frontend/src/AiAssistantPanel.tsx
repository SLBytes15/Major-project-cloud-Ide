import { KeyRound, Play, Send, Sparkles, Terminal, X } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import type {
  AiChatMode,
  AiProposedEditDto,
  AiProviderId
} from "@cloud-ide/shared";
import type { AiByokOverride, ApiClient } from "./api.js";

interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  content: string;
  proposedEdits?: AiProposedEditDto[];
  suggestedCommands?: string[];
  model?: string;
}

interface AiAssistantPanelProps {
  workspaceId: string | null;
  api: ApiClient | null;
  activeFile: { path: string; language: string; content: string } | null;
  workspaceFiles: string[];
  byokOverride: AiByokOverride;
  onUpdateByok: (next: AiByokOverride) => void;
  onApplyEdit: (edit: AiProposedEditDto) => Promise<void> | void;
  onRunCommand: (command: string) => void;
  onClose: () => void;
}

export default function AiAssistantPanel({
  workspaceId,
  api,
  activeFile,
  workspaceFiles,
  byokOverride,
  onUpdateByok,
  onApplyEdit,
  onRunCommand,
  onClose
}: AiAssistantPanelProps) {
  const [mode, setMode] = useState<AiChatMode>("ask");
  const [prompt, setPrompt] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [byokOpen, setByokOpen] = useState(false);
  const [turns, setTurns] = useState<ChatTurn[]>([]);

  const selectedModel = byokOverride.model || "gemini-2.5-flash";

  async function submitPrompt() {
    const trimmed = prompt.trim();
    if (!trimmed || !api || !workspaceId || sending) return;

    const userTurn: ChatTurn = {
      id: `u-${Date.now()}`,
      role: "user",
      content: trimmed
    };
    setTurns((curr) => [...curr, userTurn]);
    setPrompt("");
    setError("");
    setSending(true);

    try {
      const response = await api.aiChat(
        workspaceId,
        {
          message: trimmed,
          mode,
          ...(activeFile ? { activeFile } : {}),
          workspaceFiles
        },
        byokOverride
      );
      setTurns((curr) => [
        ...curr,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: response.reply,
          ...(response.proposedEdits ? { proposedEdits: response.proposedEdits } : {}),
          ...(response.suggestedCommands ? { suggestedCommands: response.suggestedCommands } : {}),
          model: response.model
        }
      ]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "AI request failed");
    } finally {
      setSending(false);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submitPrompt();
    }
  }

  return (
    <section className="ai-panel" aria-label="AI Assistant">
      <div className="ai-panel-header">
        <div className="ai-panel-title">
          <Sparkles size={14} strokeWidth={1.9} color="#7775FF" />
          <span>AI Assistant</span>
        </div>
        <div className="ai-panel-controls">
          <div className="ai-mode-toggle" role="tablist" aria-label="AI mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "ask"}
              className={`ai-mode-btn ${mode === "ask" ? "active" : ""}`}
              onClick={() => setMode("ask")}
            >
              Ask
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "build"}
              className={`ai-mode-btn ${mode === "build" ? "active" : ""}`}
              onClick={() => setMode("build")}
            >
              Build
            </button>
          </div>
          <select
            className="ai-model-select"
            aria-label="AI model"
            value={selectedModel}
            onChange={(event) =>
              onUpdateByok({ ...byokOverride, model: event.currentTarget.value })
            }
          >
            <option value="gemini-2.5-flash">gemini-2.5-flash</option>
            <option value="gemini-2.5-pro">gemini-2.5-pro</option>
            <option value="gpt-4o-mini">gpt-4o-mini</option>
            <option value="llama-3.3-70b-versatile">llama-3.3-70b-versatile</option>
          </select>
          <button
            type="button"
            className={`icon-button ${byokOpen ? "active" : ""}`}
            aria-label="Configure BYOK API key"
            title="Custom Provider / API Key (BYOK)"
            onClick={() => setByokOpen((open) => !open)}
          >
            <KeyRound size={13} strokeWidth={1.8} />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="Close AI assistant"
            onClick={onClose}
          >
            <X size={14} strokeWidth={1.8} />
          </button>
        </div>
      </div>

      {byokOpen && (
        <div className="ai-byok-drawer">
          <select
            aria-label="BYOK provider"
            value={byokOverride.provider ?? "gemini"}
            onChange={(event) =>
              onUpdateByok({
                ...byokOverride,
                provider: event.currentTarget.value as AiProviderId
              })
            }
          >
            <option value="gemini">Gemini</option>
            <option value="openai">OpenAI</option>
            <option value="groq">Groq</option>
            <option value="anthropic">Anthropic</option>
            <option value="ollama">Ollama (Local)</option>
          </select>
          <input
            type="password"
            aria-label="Custom AI API key"
            placeholder="Optional BYOK API key (overrides .env)"
            value={byokOverride.apiKey ?? ""}
            onChange={(event) =>
              onUpdateByok({ ...byokOverride, apiKey: event.currentTarget.value })
            }
          />
        </div>
      )}

      <div className="ai-chat-feed">
        {turns.length === 0 && (
          <div className="ai-empty-state">
            <p>
              {mode === "build"
                ? "Build mode proposes multi-file edits and terminal commands you can apply in one click."
                : "Ask questions about your active file, errors, or architecture."}
            </p>
          </div>
        )}
        {turns.map((turn) => (
          <div key={turn.id} className={`ai-turn ai-turn-${turn.role}`}>
            <div className="ai-turn-role">
              {turn.role === "user" ? "You" : `Assistant (${turn.model ?? selectedModel})`}
            </div>
            <div className="ai-turn-content">{turn.content}</div>
            {turn.proposedEdits && turn.proposedEdits.length > 0 && (
              <div className="ai-edits-list">
                {turn.proposedEdits.map((edit) => (
                  <div key={edit.path} className="ai-edit-card">
                    <div className="ai-edit-header">
                      <code>{edit.path}</code>
                      <button
                        type="button"
                        className="ai-apply-btn"
                        onClick={() => void onApplyEdit(edit)}
                      >
                        <Play size={11} strokeWidth={2} />
                        Apply to File
                      </button>
                    </div>
                    <p>{edit.summary}</p>
                  </div>
                ))}
              </div>
            )}
            {turn.suggestedCommands && turn.suggestedCommands.length > 0 && (
              <div className="ai-cmd-list">
                {turn.suggestedCommands.map((cmd) => (
                  <div key={cmd} className="ai-cmd-row">
                    <code>{cmd}</code>
                    <button
                      type="button"
                      className="quiet-button icon-text-btn"
                      onClick={() => onRunCommand(cmd)}
                    >
                      <Terminal size={11} strokeWidth={1.8} />
                      Run in Terminal
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
        {error && <div className="error-banner" role="alert">{error}</div>}
      </div>

      <div className="ai-composer">
        {activeFile && (
          <div className="ai-context-chips">
            <span className="ai-context-chip">@{activeFile.path}</span>
          </div>
        )}
        <div className="ai-input-row">
          <textarea
            aria-label="Ask AI Assistant"
            placeholder={
              mode === "build"
                ? "Describe a feature or fix to build..."
                : "Ask about this file... (Enter to send)"
            }
            rows={2}
            value={prompt}
            onChange={(event) => setPrompt(event.currentTarget.value)}
            onKeyDown={handleKeyDown}
          />
          <button
            type="button"
            className="primary-button icon-text-btn"
            aria-label="Send AI prompt"
            disabled={sending || !prompt.trim() || !workspaceId}
            onClick={() => void submitPrompt()}
          >
            <Send size={13} strokeWidth={1.8} />
          </button>
        </div>
      </div>
    </section>
  );
}
