import { Database, FileCode2, Folder, FolderOpen, GitBranch, Terminal } from "lucide-react";

interface FileIconProps {
  name: string;
  isDirectory?: boolean;
  isExpanded?: boolean;
}

export default function FileIcon({ name, isDirectory = false, isExpanded = false }: FileIconProps) {
  if (isDirectory) {
    const FolderGlyph = isExpanded ? FolderOpen : Folder;
    return <FolderGlyph className="file-svg-icon folder-glyph" size={15} strokeWidth={1.8} aria-hidden="true" />;
  }

  const lower = name.toLowerCase();
  const ext = lower.split(".").pop() ?? "";

  if (lower === "dockerfile" || lower.startsWith("dockerfile.")) {
    return (
      <svg className="file-svg-icon" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
        <rect x="2" y="7" width="3" height="2.5" rx="0.5" fill="#38BDF8" />
        <rect x="5.5" y="7" width="3" height="2.5" rx="0.5" fill="#38BDF8" />
        <rect x="9" y="7" width="3" height="2.5" rx="0.5" fill="#38BDF8" />
        <rect x="5.5" y="4" width="3" height="2.5" rx="0.5" fill="#38BDF8" />
        <path d="M1.5 10.5H14.5C14.2 13 12 14.5 8 14.5C4 14.5 1.8 13 1.5 10.5Z" fill="#0284C7" />
      </svg>
    );
  }

  if (lower.startsWith(".git")) {
    return <GitBranch className="file-svg-icon" size={14} strokeWidth={2} color="#F97316" aria-hidden="true" />;
  }

  switch (ext) {
    case "py":
      return (
        <svg className="file-svg-icon" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
          <path d="M8 1.5C5.2 1.5 5 3.1 5 4.2V6h3.2v.8H3.8C2.5 6.8 1.5 7.9 1.5 9.8c0 1.9 1 2.9 2.3 2.9H5v-1.6c0-1.3 1-2.3 2.3-2.3h3.2c1 0 1.8-.8 1.8-1.8V4.2c0-1.5-1.2-2.7-4.3-2.7Z" fill="#3B82F6" />
          <path d="M8 14.5c2.8 0 3-1.6 3-2.7V10H7.8v-.8h4.4c1.3 0 2.3-1.1 2.3-3 0-1.9-1-2.9-2.3-2.9H11v1.6c0 1.3-1 2.3-2.3 2.3H5.5c-1 0-1.8.8-1.8 1.8v2.8c0 1.5 1.2 2.7 4.3 2.7Z" fill="#FACC15" />
        </svg>
      );
    case "ts":
    case "tsx":
      return (
        <svg className="file-svg-icon" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
          <rect x="1.5" y="1.5" width="13" height="13" rx="2.5" fill={ext === "tsx" ? "#0EA5E9" : "#3178C6"} />
          <text x="8" y="11" textAnchor="middle" fill="#FFFFFF" fontSize="6.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">
            {ext === "tsx" ? "TX" : "TS"}
          </text>
        </svg>
      );
    case "js":
    case "mjs":
    case "cjs":
      return (
        <svg className="file-svg-icon" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
          <rect x="1.5" y="1.5" width="13" height="13" rx="2.5" fill="#FACC15" />
          <text x="8" y="11" textAnchor="middle" fill="#18181B" fontSize="6.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">
            JS
          </text>
        </svg>
      );
    case "jsx":
      return (
        <svg className="file-svg-icon" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
          <circle cx="8" cy="8" r="1.5" fill="#38BDF8" />
          <ellipse cx="8" cy="8" rx="6" ry="2.4" stroke="#38BDF8" strokeWidth="1.2" fill="none" />
          <ellipse cx="8" cy="8" rx="6" ry="2.4" transform="rotate(60 8 8)" stroke="#38BDF8" strokeWidth="1.2" fill="none" />
          <ellipse cx="8" cy="8" rx="6" ry="2.4" transform="rotate(-60 8 8)" stroke="#38BDF8" strokeWidth="1.2" fill="none" />
        </svg>
      );
    case "html":
    case "htm":
      return (
        <svg className="file-svg-icon" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
          <path d="M2.5 2L3.5 13L8 14.5L12.5 13L13.5 2H2.5Z" fill="#E34F26" />
          <path d="M5 5.2H11L10.8 7H6.8L7 8.8H10.6L10.2 11.8L8 12.4L5.8 11.8L5.6 10H7.2L7.3 10.8L8 11L8.7 10.8L8.9 9.8H5.5L5 5.2Z" fill="#FFFFFF" />
        </svg>
      );
    case "css":
    case "scss":
      return (
        <svg className="file-svg-icon" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
          <path d="M2.5 2L3.5 13L8 14.5L12.5 13L13.5 2H2.5Z" fill="#2563EB" />
          <path d="M5.2 5.2H10.8L10.6 7H6.8L7 8.6H10.4L10 11.8L8 12.4L6 11.8L5.8 10.2H7.4L7.5 10.8L8 11L8.5 10.8L8.7 9.8H5.6L5.2 5.2Z" fill="#FFFFFF" />
        </svg>
      );
    case "json":
      return (
        <svg className="file-svg-icon" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
          <rect x="1.5" y="1.5" width="13" height="13" rx="2.5" fill="#27272A" stroke="#FBBF24" strokeWidth="1" />
          <text x="8" y="11" textAnchor="middle" fill="#FBBF24" fontSize="7" fontWeight="700" fontFamily="JetBrains Mono, monospace">
            {"{}"}
          </text>
        </svg>
      );
    case "rs":
      return (
        <svg className="file-svg-icon" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
          <circle cx="8" cy="8" r="5.5" stroke="#FB923C" strokeWidth="1.6" fill="none" />
          <text x="8" y="10.2" textAnchor="middle" fill="#FB923C" fontSize="6.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">
            R
          </text>
        </svg>
      );
    case "go":
      return (
        <svg className="file-svg-icon" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
          <rect x="1.5" y="3.5" width="13" height="9" rx="2.5" fill="#06B6D4" />
          <text x="8" y="10.3" textAnchor="middle" fill="#083344" fontSize="6.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">
            GO
          </text>
        </svg>
      );
    case "cpp":
    case "cc":
    case "cxx":
    case "hpp":
    case "h":
    case "c":
      return (
        <svg className="file-svg-icon" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
          <rect x="1.5" y="1.5" width="13" height="13" rx="2.5" fill="#4F46E5" />
          <text x="8" y="10.8" textAnchor="middle" fill="#FFFFFF" fontSize="6" fontWeight="700" fontFamily="JetBrains Mono, monospace">
            {ext === "c" ? "C" : "C++"}
          </text>
        </svg>
      );
    case "java":
      return (
        <svg className="file-svg-icon" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
          <rect x="1.5" y="1.5" width="13" height="13" rx="2.5" fill="#DC2626" />
          <text x="8" y="10.8" textAnchor="middle" fill="#FFFFFF" fontSize="6" fontWeight="700" fontFamily="JetBrains Mono, monospace">
            JV
          </text>
        </svg>
      );
    case "php":
      return (
        <svg className="file-svg-icon" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
          <rect x="1.5" y="3" width="13" height="10" rx="2.5" fill="#6366F1" />
          <text x="8" y="10.3" textAnchor="middle" fill="#FFFFFF" fontSize="5.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">
            PHP
          </text>
        </svg>
      );
    case "rb":
      return (
        <svg className="file-svg-icon" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
          <polygon points="8,2 14,6 8,14 2,6" fill="#EF4444" />
        </svg>
      );
    case "md":
      return (
        <svg className="file-svg-icon" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
          <rect x="1.5" y="2.5" width="13" height="11" rx="2" fill="#27272A" stroke="#94A3B8" strokeWidth="1.2" />
          <text x="8" y="10.3" textAnchor="middle" fill="#E2E8F0" fontSize="6" fontWeight="700" fontFamily="JetBrains Mono, monospace">
            MD
          </text>
        </svg>
      );
    case "yml":
    case "yaml":
      return (
        <svg className="file-svg-icon" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
          <rect x="1.5" y="1.5" width="13" height="13" rx="2.5" fill="#EC4899" />
          <text x="8" y="10.8" textAnchor="middle" fill="#FFFFFF" fontSize="5.8" fontWeight="700" fontFamily="JetBrains Mono, monospace">
            YML
          </text>
        </svg>
      );
    case "sql":
      return <Database className="file-svg-icon" size={14} strokeWidth={1.8} color="#38BDF8" aria-hidden="true" />;
    case "sh":
    case "bash":
      return <Terminal className="file-svg-icon" size={14} strokeWidth={1.8} color="#46C98B" aria-hidden="true" />;
    default:
      return <FileCode2 className="file-svg-icon" size={14} strokeWidth={1.8} color="#8B909B" aria-hidden="true" />;
  }
}
