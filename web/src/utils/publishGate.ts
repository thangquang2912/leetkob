/** What the page knows about a lab that is not published yet. */
export interface PublishGateInput {
  readonly deadline: string | null;
  readonly nowMs: number;
  readonly submissions: readonly { readonly status: string; readonly counted: boolean }[];
  readonly pendingReviews: number;
}

export interface PublishCheck {
  readonly id: 'deadline' | 'judging' | 'reviews' | 'sample';
  /** `info` is a step that only the server can settle, so the page never shows it as done. */
  readonly state: 'done' | 'wait' | 'info';
  readonly title: string;
  readonly detail: string;
}

/**
 * The conditions the server checks on Publish, in its order (`publishLab` in
 * `src/db/sqlite-store.ts`). This is a preview for the TA: the server decides, so the page must not
 * disable the Publish button because of it.
 */
export function publishChecks(input: PublishGateInput): readonly PublishCheck[] {
  const { deadline, nowMs, submissions, pendingReviews } = input;
  // Only a student's latest submission is marked, so an older one still being judged blocks nothing.
  const counted = submissions.filter((s) => s.counted);
  const judging = counted.filter((s) => s.status === 'queued' || s.status === 'judging').length;
  const deadlineOpen = deadline !== null && nowMs <= Date.parse(deadline);

  return [
    {
      id: 'deadline',
      state: deadlineOpen ? 'wait' : 'done',
      title:
        deadline === null ? 'No deadline set' : deadlineOpen ? 'Still open' : 'Deadline passed',
      detail: deadlineOpen
        ? 'Publish after the deadline'
        : deadline === null
          ? 'Publishing closes the lab'
          : 'No more submissions'
    },
    {
      id: 'judging',
      state: judging > 0 ? 'wait' : 'done',
      title: judging > 0 ? `${judging} still being judged` : 'Judging finished',
      detail: `${counted.length - judging} of ${counted.length} submissions done`
    },
    {
      id: 'reviews',
      state: pendingReviews > 0 ? 'wait' : 'done',
      title: pendingReviews > 0 ? `${pendingReviews} to review` : 'Queue is empty',
      detail: pendingReviews > 0 ? 'Every item needs a decision' : 'Every flagged item is decided'
    },
    {
      id: 'sample',
      state: 'info',
      title: 'Random 10% of passes',
      detail: 'Drawn when you press Publish'
    }
  ];
}
