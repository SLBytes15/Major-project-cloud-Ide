import { CheckCircle2 } from "lucide-react";
import { useEffect, useState } from "react";

interface WorkspaceProvisioningOverlayProps {
  open: boolean;
  ready: boolean;
  workspaceLabel: string;
  onComplete: () => void;
}

interface ProvisioningStep {
  pendingTitle: string;
  doneTitle: string;
  subtitle: string;
}

const STEPS: ProvisioningStep[] = [
  {
    pendingTitle: "Setting up your workspace...",
    doneTitle: "Workspace is ready",
    subtitle: "Initializing isolated project directory"
  },
  {
    pendingTitle: "Configuring Docker sandbox & LSP...",
    doneTitle: "Sandbox & LSP ready",
    subtitle: "Seccomp, cgroups (256 MB) & language server attached"
  },
  {
    pendingTitle: "Syncing files & Yjs collaboration...",
    doneTitle: "Environment synced!",
    subtitle: "Ready for real-time coding & live preview"
  }
];

export default function WorkspaceProvisioningOverlay({
  open,
  ready,
  workspaceLabel,
  onComplete
}: WorkspaceProvisioningOverlayProps) {
  const [completedCount, setCompletedCount] = useState(0);

  useEffect(() => {
    if (!open) {
      setCompletedCount(0);
      return;
    }

    const t1 = window.setTimeout(() => setCompletedCount((c) => Math.max(c, 1)), 350);
    const t2 = window.setTimeout(() => setCompletedCount((c) => Math.max(c, 2)), 750);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !ready || completedCount < 2) return;
    const t3 = window.setTimeout(() => setCompletedCount(3), 400);
    return () => window.clearTimeout(t3);
  }, [open, ready, completedCount]);

  const allDone = ready && completedCount >= 3;

  useEffect(() => {
    if (!open || !allDone) return;
    const autoTimer = window.setTimeout(onComplete, 700);
    return () => window.clearTimeout(autoTimer);
  }, [open, allDone, onComplete]);

  if (!open) return null;

  return (
    <div
      className="provisioning-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Workspace provisioning"
    >
      <div className="provisioning-card">
        <div className="provisioning-header">
          <span className="brand-mark">C</span>
          <div>
            <h2>{allDone ? "All set & ready to go!" : `Provisioning ${workspaceLabel}`}</h2>
            <p>
              {allDone
                ? "Your isolated cloud workspace is live."
                : "Preparing container runtime, language server, and file sync."}
            </p>
          </div>
        </div>

        <ol className="provisioning-steps">
          {STEPS.map((step, index) => {
            const isDone = index < completedCount && (index < 2 || ready);
            const isActive = !isDone && index === Math.min(completedCount, 2);
            return (
              <li
                key={step.pendingTitle}
                className={`provisioning-step ${isDone ? "done" : isActive ? "active" : "pending"}`}
              >
                <span className="provisioning-icon" aria-hidden="true">
                  {isDone ? (
                    <CheckCircle2 size={18} strokeWidth={2.2} color="#22C55E" />
                  ) : (
                    <span className={`provisioning-spinner ${isActive ? "pulsing" : ""}`} />
                  )}
                </span>
                <div className="provisioning-step-text">
                  <div className="provisioning-step-title">
                    {isDone ? step.doneTitle : step.pendingTitle}
                  </div>
                  <div className="provisioning-step-sub">{step.subtitle}</div>
                </div>
              </li>
            );
          })}
        </ol>

        {allDone && (
          <div className="provisioning-footer">
            <button type="button" className="provisioning-enter-btn" onClick={onComplete}>
              Enter Workspace
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
