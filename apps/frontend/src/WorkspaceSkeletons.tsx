export function ExplorerSkeleton() {
  const widths = ["62%", "78%", "54%", "84%", "68%", "48%", "74%"];
  return (
    <div className="explorer-skeleton" aria-label="Loading file tree">
      {widths.map((width, index) => (
        <div key={index} className="skeleton-tree-row">
          <span className="skeleton-dot" />
          <span className="skeleton-line" style={{ width }} />
        </div>
      ))}
    </div>
  );
}

export function EditorSkeletonAndRingLoader() {
  const codeWidths = ["38%", "64%", "52%", "72%", "44%", "60%", "30%", "56%"];
  return (
    <div className="editor-loading-state" role="status" aria-label="Loading workspace">
      <div className="editor-skeleton-tabs">
        <span className="skeleton-tab" />
        <span className="skeleton-tab short" />
      </div>
      <div className="editor-skeleton-lines">
        {codeWidths.map((width, index) => (
          <div key={index} className="skeleton-code-row">
            <span className="skeleton-gutter" />
            <span className="skeleton-line" style={{ width }} />
          </div>
        ))}
      </div>
      <div className="brand-ring-loader-wrap">
        <div className="brand-ring-loader">
          <div className="brand-ring-arc" />
          <div className="brand-ring-core">
            <span className="brand-ring-glyph">C</span>
          </div>
        </div>
        <span className="brand-ring-caption">Initializing Cloud IDE…</span>
      </div>
    </div>
  );
}
