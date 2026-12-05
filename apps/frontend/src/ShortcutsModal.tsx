import { Keyboard, X } from "lucide-react";

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_GROUPS: Array<{
  title: string;
  items: Array<{ label: string; keys: string[] }>;
}> = [
  {
    title: "Navigation & Command Palette",
    items: [
      { label: "Command Palette / Quick Open", keys: ["⌘/Ctrl", "K"] },
      { label: "Quick Open File", keys: ["⌘/Ctrl", "P"] },
      { label: "Switch to Tab 1–9", keys: ["Alt", "1–9"] },
      { label: "Keyboard Shortcuts Cheat Sheet", keys: ["⌘/Ctrl", "/"] }
    ]
  },
  {
    title: "Editor & Execution",
    items: [
      { label: "Save Active File", keys: ["⌘/Ctrl", "S"] },
      { label: "Run Active File", keys: ["⌘/Ctrl", "Enter"] },
      { label: "Accept AI Ghost-Text", keys: ["Tab"] },
      { label: "Emmet Snippet Expand", keys: ["!", "Tab"] }
    ]
  },
  {
    title: "Panels & AI",
    items: [
      { label: "Toggle Explorer Sidebar", keys: ["⌘/Ctrl", "B"] },
      { label: "Toggle AI Assistant", keys: ["⌘/Ctrl", "I"] },
      { label: "Toggle Live Preview", keys: ["⌘/Ctrl", "Shift", "V"] },
      { label: "Open Source Control (Git)", keys: ["⌘/Ctrl", "Shift", "G"] }
    ]
  },
  {
    title: "Terminal",
    items: [
      { label: "Toggle Terminal / Output", keys: ["⌘/Ctrl", "J"] },
      { label: "Toggle Terminal (Alt)", keys: ["Ctrl", "`"] }
    ]
  }
];

export default function ShortcutsModal({ open, onClose }: ShortcutsModalProps) {
  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal-card shortcuts-modal-card">
        <div className="modal-header">
          <div className="shortcuts-header-title">
            <Keyboard size={16} strokeWidth={1.8} />
            <h2>Keyboard Shortcuts</h2>
          </div>
          <button type="button" className="icon-button" aria-label="Close shortcuts" onClick={onClose}>
            <X size={15} strokeWidth={1.8} />
          </button>
        </div>

        <div className="shortcuts-grid">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="shortcuts-group">
              <h3>{group.title}</h3>
              <div className="shortcuts-list">
                {group.items.map((item) => (
                  <div key={item.label} className="shortcut-row">
                    <span>{item.label}</span>
                    <div className="shortcut-keys">
                      {item.keys.map((key) => (
                        <kbd key={key} className="shortcut-keycap">{key}</kbd>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
