import { useState } from 'react';
import type { LabSummaryDto } from '../types/api';

interface LabSidebarProps {
  readonly title: string;
  readonly labs: readonly LabSummaryDto[];
  readonly activeLabId: string;
  /** What an unpublished lab is called: a draft to its TA, but not to a student. */
  readonly unpublishedLabel?: string;
  readonly showCreateButton?: boolean;
  readonly onCreateClick?: () => void;
  readonly onRefresh: () => void;
  readonly onSelectLab: (labId: string) => void;
}

export function LabSidebar({
  title,
  labs,
  activeLabId,
  unpublishedLabel = 'Draft',
  showCreateButton = false,
  onCreateClick,
  onRefresh,
  onSelectLab
}: LabSidebarProps) {
  const [query, setQuery] = useState('');
  const normalized = query.trim().toLowerCase();
  const filteredLabs = normalized
    ? labs.filter(
        (lab) =>
          lab.title.toLowerCase().includes(normalized) ||
          (lab.className ?? '').toLowerCase().includes(normalized)
      )
    : labs;

  return (
    <aside className="sidebar card">
      {showCreateButton && onCreateClick ? (
        <button type="button" className="btn btn-primary full-width" onClick={onCreateClick}>
          + Create Lab
        </button>
      ) : null}

      <div className="sidebar-section">
        <div className="row-between mb-sm">
          <h3>{title}</h3>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onRefresh}>
            Refresh
          </button>
        </div>

        <div className="search-box">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search labs by name..."
            aria-label="Search labs by name"
          />
          {query ? (
            <button
              type="button"
              className="search-clear"
              onClick={() => setQuery('')}
              aria-label="Clear search"
            >
              ×
            </button>
          ) : null}
        </div>

        <div className="lab-list">
          {labs.length === 0 ? (
            <p className="muted">No labs yet.</p>
          ) : filteredLabs.length === 0 ? (
            <p className="muted">No labs match &ldquo;{query.trim()}&rdquo;.</p>
          ) : (
            filteredLabs.map((lab) => (
              <button
                key={lab.labId}
                type="button"
                className={`lab-item-btn ${lab.labId === activeLabId ? 'active' : ''}`}
                onClick={() => onSelectLab(lab.labId)}
              >
                <span className="lab-item-title">{lab.title}</span>
                <div className="lab-item-meta">
                  {lab.className ? <span className="meta-chip">{lab.className}</span> : null}
                  {lab.publishedAt !== undefined ? (
                    <span
                      className={`pill pill-xs ${
                        lab.publishedAt ? 'pill-published' : 'pill-draft'
                      }`}
                    >
                      {lab.publishedAt ? 'Published' : unpublishedLabel}
                    </span>
                  ) : null}
                  {lab.pendingReviewCount !== undefined && lab.pendingReviewCount > 0 ? (
                    <span className="pill pill-xs pill-pending">
                      {lab.pendingReviewCount} pending
                    </span>
                  ) : null}
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </aside>
  );
}
