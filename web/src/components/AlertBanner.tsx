import type { AlertState } from '../types/api';

interface AlertBannerProps {
  readonly alert: AlertState | null;
  readonly onDismiss: () => void;
}

export function AlertBanner({ alert, onDismiss }: AlertBannerProps) {
  if (!alert) {
    return null;
  }

  return (
    <div className={`alert ${alert.kind === 'ok' ? 'alert-ok' : 'alert-error'}`} role="status">
      <span>{alert.message}</span>
      <button type="button" className="btn btn-secondary btn-sm" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}
