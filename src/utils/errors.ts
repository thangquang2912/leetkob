import type { FastifyReply } from 'fastify';

export type ProblemSlug =
  | 'unauthenticated'
  | 'invalid-credentials'
  | 'role-forbidden'
  | 'invalid-lab-id'
  | 'invalid-request'
  | 'submission-too-large'
  | 'deadline-passed'
  | 'class-not-found'
  | 'lab-not-found'
  | 'submission-not-found'
  | 'review-not-found'
  | 'publish-blocked'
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
  'class-not-found': { status: 404, title: 'Class not found' },
  'lab-not-found': { status: 404, title: 'Lab not found' },
  'submission-not-found': { status: 404, title: 'Submission not found' },
  'review-not-found': { status: 404, title: 'Review item not found' },
  'publish-blocked': { status: 409, title: 'Publish blocked by pending reviews' },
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
