import { useState, type FormEvent } from "react";
import type { GitStatusDto } from "@cloud-ide/shared";

interface SourceControlPanelProps {
  status: GitStatusDto | null;
  loading: boolean;
  onRefresh: () => void | Promise<void>;
  onInit: () => void | Promise<void>;
  onCommit: (message: string) => void | Promise<void>;
  onBranch: (name: string) => void | Promise<void>;
  onPush: (token?: string) => void | Promise<void>;
  onPull: (token?: string) => void | Promise<void>;
}

const STATUS_BADGE: Record<string, string> = {
  modified: "M",
  added: "A",
  deleted: "D",
  untracked: "U"
};

export default function SourceControlPanel({
  status,
  loading,
  onRefresh,
  onInit,
  onCommit,
  onBranch,
  onPush,
  onPull
}: SourceControlPanelProps) {
  const [commitMessage, setCommitMessage] = useState("");
  const [branchDraft, setBranchDraft] = useState("");
  const [patDraft, setPatDraft] = useState("");

  async function handleCommit(event: FormEvent) {
    event.preventDefault();
    const message = commitMessage.trim();
    if (!message) return;
    await onCommit(message);
    setCommitMessage("");
  }

  async function handleBranch(event: FormEvent) {
    event.preventDefault();
    const name = branchDraft.trim();
    if (!name) return;
    await onBranch(name);
    setBranchDraft("");
  }

  return (
    <aside className="sc-panel" aria-label="Source control">
      <div className="explorer-heading">
        <span>SOURCE CONTROL</span>
        <div className="explorer-create-actions">
          <button
            type="button"
            aria-label="Refresh Git status"
            onClick={() => void onRefresh()}
            disabled={loading}
          >
            ↻
          </button>
        </div>
      </div>

      {!status?.initialized ? (
        <div className="sc-empty">
          <p>This workspace is not yet a Git repository.</p>
          <button
            type="button"
            className="primary-button"
            disabled={loading}
            onClick={() => void onInit()}
          >
            Initialize Repository
          </button>
        </div>
      ) : (
        <div className="sc-body">
          <div className="sc-branch-row">
            <span className="sc-branch-pill">⑂ {status.branch ?? "main"}</span>
            <div className="sc-remote-actions">
              <button
                type="button"
                className="quiet-button"
                disabled={loading}
                onClick={() => void onPull(patDraft.trim() || undefined)}
              >
                Pull
              </button>
              <button
                type="button"
                className="quiet-button"
                disabled={loading}
                onClick={() => void onPush(patDraft.trim() || undefined)}
              >
                Push
              </button>
            </div>
          </div>

          <form className="sc-form" onSubmit={(event) => void handleCommit(event)}>
            <input
              type="text"
              aria-label="Commit message"
              placeholder="Commit message..."
              value={commitMessage}
              onChange={(event) => setCommitMessage(event.currentTarget.value)}
              required
            />
            <button
              type="submit"
              className="primary-button"
              disabled={loading || status.files.length === 0}
            >
              Commit ({status.files.length})
            </button>
          </form>

          <form className="sc-branch-form" onSubmit={(event) => void handleBranch(event)}>
            <input
              type="text"
              aria-label="Branch name"
              placeholder="New or existing branch..."
              value={branchDraft}
              onChange={(event) => setBranchDraft(event.currentTarget.value)}
            />
            <button type="submit" className="quiet-button" disabled={loading || !branchDraft.trim()}>
              Switch
            </button>
          </form>

          <div className="sc-pat-field">
            <input
              type="password"
              aria-label="GitHub personal access token"
              placeholder="Optional GitHub PAT for push/pull"
              value={patDraft}
              onChange={(event) => setPatDraft(event.currentTarget.value)}
            />
          </div>

          <div className="sc-section-title">CHANGES ({status.files.length})</div>
          {status.files.length === 0 ? (
            <div className="sc-muted">Working tree clean.</div>
          ) : (
            <ul className="sc-file-list">
              {status.files.map((file) => (
                <li key={file.path} className="sc-file-item">
                  <span className="sc-file-path" title={file.path}>{file.path}</span>
                  <span className={`sc-status-badge status-${file.status}`}>
                    {STATUS_BADGE[file.status] ?? "M"}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {status.commits.length > 0 && (
            <>
              <div className="sc-section-title">RECENT COMMITS</div>
              <ul className="sc-commit-list">
                {status.commits.slice(0, 6).map((commit) => (
                  <li key={commit.oid} className="sc-commit-item">
                    <div className="sc-commit-msg">{commit.message}</div>
                    <div className="sc-commit-meta">
                      <code>{commit.oid.slice(0, 7)}</code>
                      <span>{commit.authorName}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </aside>
  );
}
