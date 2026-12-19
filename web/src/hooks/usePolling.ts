import { useEffect } from 'react';

/** While a submission is queued or judging, its status changes within seconds. */
export const FAST_POLL_MS = 1500;
/** Otherwise poll only to notice a Publish, a new submission or an appeal decision. */
export const IDLE_POLL_MS = 5000;

/**
 * Calls `poll` every `intervalMs` while the tab is visible. `isCurrent` turns false once the page
 * moves on (another lab, unmount), so a late response must check it before updating state.
 * A failed poll keeps what is on screen; the next one tries again.
 */
export function usePolling(
  poll: (isCurrent: () => boolean) => Promise<void>,
  intervalMs: number
): void {
  useEffect(() => {
    let current = true;
    let running = false;
    const timer = window.setInterval(() => {
      if (running || document.hidden) return;
      running = true;
      poll(() => current)
        .catch(() => undefined)
        .finally(() => {
          running = false;
        });
    }, intervalMs);
    return () => {
      current = false;
      window.clearInterval(timer);
    };
  }, [poll, intervalMs]);
}
