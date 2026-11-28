interface CodeViewerProps {
  readonly sourceCode: string;
  readonly selectedLines: ReadonlyMap<number, string>;
  readonly onToggleLine?: (lineNumber: number, lineText: string) => void;
}

export function CodeViewer({ sourceCode, selectedLines, onToggleLine }: CodeViewerProps) {
  const lines = sourceCode.split('\n');

  return (
    <div className="code-viewer">
      <div className="code-viewer-bar">
        <span>C++17 Source ({lines.length} lines)</span>
        {onToggleLine ? (
          <span className="code-viewer-hint">Click any line to toggle evidence</span>
        ) : null}
      </div>
      <div className="code-viewer-body">
        {lines.map((lineText, idx) => {
          const lineNumber = idx + 1;
          const isHighlighted = selectedLines.has(lineNumber);
          return (
            <div
              key={lineNumber}
              className={`code-line ${isHighlighted ? 'highlighted' : ''}`}
              title={onToggleLine ? 'Click line to toggle as evidence' : undefined}
              onClick={onToggleLine ? () => onToggleLine(lineNumber, lineText) : undefined}
            >
              <span className="line-num">{lineNumber}</span>
              <span className="line-text">{lineText}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
