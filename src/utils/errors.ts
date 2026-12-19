import type { FastifyReply } from 'fastify';

export type ProblemSlug =
  | 'unauthenticated'
  | 'invalid-credentials'
  | 'role-forbidden'
  | 'invalid-lab-id'
  | 'invalid-request'
  | 'submission-too-large'
  | 'deadline-passed'
  | 'deadline-not-passed'
  | 'lab-already-published'
  | 'class-not-found'
  | 'lab-not-found'
  | 'submission-not-found'
  | 'review-not-found'
  | 'publish-blocked'
  | 'review-decision-final'
  | 'appeal-not-found'
  | 'lab-not-published'
  | 'appeal-window-closed'
  | 'appeal-already-exists'
  | 'appeal-not-open'
  | 'appeal-not-rejected'
  | 'appeal-reopen-not-allowed'
  | 'constraint-not-deducted'
  | 'invalid-pagination'
  | 'internal-error';

export interface ProblemDetails {
  readonly type: `https://leetkob.example/problems/${ProblemSlug}`;
  readonly title: string;
  readonly status: number;
  readonly detail: string;
  readonly instance: string;
}

const PROBLEM_CATALOG: Record<ProblemSlug, { status: number; title: string }> = {
  unauthenticated: { status: 401, title: 'Authentication required' },
  'invalid-credentials': { status: 401, title: 'Invalid credentials' },
  'role-forbidden': { status: 403, title: 'Forbidden' },
  'invalid-lab-id': { status: 400, title: 'Invalid lab ID' },
  'invalid-request': { status: 400, title: 'Invalid request' },
  'submission-too-large': { status: 413, title: 'Submission too large' },
  'deadline-passed': { status: 409, title: 'Lab deadline has passed' },
  'deadline-not-passed': { status: 409, title: 'Lab deadline has not passed' },
  'lab-already-published': { status: 409, title: 'Lab marks are already published' },
  'class-not-found': { status: 404, title: 'Class not found' },
  'lab-not-found': { status: 404, title: 'Lab not found' },
  'submission-not-found': { status: 404, title: 'Submission not found' },
  'review-not-found': { status: 404, title: 'Review item not found' },
  'publish-blocked': { status: 409, title: 'Publish blocked by pending reviews' },
  'review-decision-final': { status: 409, title: 'Review decision is final' },
  'appeal-not-found': { status: 404, title: 'Appeal not found' },
  'lab-not-published': { status: 409, title: 'Lab marks are not published' },
  'appeal-window-closed': { status: 409, title: 'Appeal window is closed' },
  'appeal-already-exists': { status: 409, title: 'Appeal already exists' },
  'appeal-not-open': { status: 409, title: 'Appeal is not open' },
  'appeal-not-rejected': { status: 409, title: 'Appeal is not rejected' },
  'appeal-reopen-not-allowed': { status: 409, title: 'Reopening appeals is not allowed' },
  'constraint-not-deducted': { status: 422, title: 'No deduction to appeal' },
  'invalid-pagination': { status: 400, title: 'Invalid pagination parameters' },
  'internal-error': { status: 500, title: 'Internal server error' }
};

export function sendProblem(
  reply: FastifyReply,
  slug: ProblemSlug,
  detail: string,
  instance: string
): FastifyReply {
  const meta = PROBLEM_CATALOG[slug];
  const body: ProblemDetails = {
    type: `https://leetkob.example/problems/${slug}`,
    title: meta.title,
    status: meta.status,
    detail,
    instance
  };

  if (slug === 'unauthenticated') {
    reply.header('WWW-Authenticate', 'Bearer');
  }

  return reply
    .code(meta.status)
    .header('Content-Type', 'application/problem+json; charset=utf-8')
    .send(body);
}
