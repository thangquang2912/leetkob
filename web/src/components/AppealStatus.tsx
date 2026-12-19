import type { AppealDto } from '../types/api';
import { formatDateTime } from '../utils/format';

const STATUS_PILL: Record<AppealDto['status'], string> = {
  open: 'pill pill-pending',
  accepted: 'pill pill-pass',
  rejected: 'pill pill-violation'
};

/** The appeal's status and its full history: who did what, when and why. */
export function AppealStatus({ appeal }: { readonly appeal: AppealDto }) {
  return (
    <div className="stack-sm">
      <div className="row-gap">
        <span className={STATUS_PILL[appeal.status]}>Appeal {appeal.status}</span>
      </div>
      <ol className="appeal-history">
        {appeal.events.map((event) => (
          <li key={`${event.createdAt}-${event.action}`}>
            <span className="muted">
              {formatDateTime(event.createdAt)} · {event.actor} {event.action} the appeal:
            </span>{' '}
            {event.reason}
          </li>
        ))}
      </ol>
    </div>
  );
}
