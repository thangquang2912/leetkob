import { Highlight, type PrismTheme } from 'prism-react-renderer';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

interface CodeViewerProps {
  readonly sourceCode: string;
  readonly selectedLines: ReadonlyMap<number, string>;
  readonly onToggleLine?: (lineNumber: number, lineText: string) => void;
}

const CPP_THEME: PrismTheme = {
  plain: {},
  styles: [
    { types: ['comment'], style: { color: '#94a3b8', fontStyle: 'italic' } },
    { types: ['keyword', 'directive'], style: { color: '#c4a7f5' } },
    { types: ['function'], style: { color: '#7cc7ff' } },
    { types: ['class-name'], style: { color: '#5eead4' } },
    { types: ['string', 'char'], style: { color: '#a7e3a1' } },
    { types: ['number', 'boolean'], style: { color: '#fbbf77' } }
  ]
};

/** The arrow keys move between lines, so the whole file is one stop for the Tab key. */
function moveFocus(ev: KeyboardEvent<HTMLButtonElement>) {
  const line = ev.currentTarget;
  const target =
    ev.key === 'ArrowDown'
      ? line.nextElementSibling
      : ev.key === 'ArrowUp'
        ? line.previousElementSibling
        : null;
  if (target instanceof HTMLElement) {
    ev.preventDefault();
    target.focus();
  }
}

export function CodeViewer({ sourceCode, selectedLines, onToggleLine }: CodeViewerProps) {
  // The server compares evidence text with the source, so it must come from this split.
  const lines = sourceCode.split('\n');
  const bodyRef = useRef<HTMLDivElement>(null);
  // Fixed when the viewer opens: a poll or a click on a line must not scroll the code again.
  const [firstEvidence] = useState(() =>
    selectedLines.size > 0 ? Math.min(...selectedLines.keys()) : null
  );

  useEffect(() => {
    const body = bodyRef.current;
    const line = firstEvidence === null ? undefined : body?.children[firstEvidence - 1];
    if (body && line instanceof HTMLElement) {
      // Not scrollIntoView, which would move the whole page too.
      body.scrollTop = line.offsetTop - (body.clientHeight - line.offsetHeight) / 2;
    }
  }, [firstEvidence]);

  return (
    <div className="code-viewer">
      <div className="code-viewer-bar">
        <span>C++17 Source ({lines.length} lines)</span>
        {onToggleLine ? (
          <span className="code-viewer-hint">Click any line to toggle evidence</span>
        ) : null}
      </div>
      <Highlight code={sourceCode} language="cpp" theme={CPP_THEME}>
        {({ tokens, getTokenProps }) => (
          <div className="code-viewer-body" ref={bodyRef}>
            {lines.map((lineText, idx) => {
              const lineNumber = idx + 1;
              const isSelected = selectedLines.has(lineNumber);
              const className = `code-line ${isSelected ? 'highlighted' : ''}`;
              // Prism also splits at a lone \r. Plain text is better than colours on the wrong line.
              const lineTokens = tokens.length === lines.length ? tokens[idx] : undefined;
              const content = (
                <>
                  <span className="line-num">{lineNumber}</span>
                  <span className="line-text">
                    {lineTokens
                      ? lineTokens.map((token, key) => (
                          <span key={key} {...getTokenProps({ token })} />
                        ))
                      : lineText}
                  </span>
                </>
              );
              return onToggleLine ? (
                <button
                  key={lineNumber}
                  type="button"
                  className={className}
                  aria-pressed={isSelected}
                  tabIndex={lineNumber === (firstEvidence ?? 1) ? 0 : -1}
                  onKeyDown={moveFocus}
                  onClick={() => onToggleLine(lineNumber, lineText)}
                >
                  {content}
                </button>
              ) : (
                <div key={lineNumber} className={className}>
                  {content}
                </div>
              );
            })}
          </div>
        )}
      </Highlight>
    </div>
  );
}
