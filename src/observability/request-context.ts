import type { FastifyRequest } from 'fastify';
import { UUID_REGEX } from '../utils/validation.js';

const requestSubmissionIds = new WeakMap<FastifyRequest, string>();

export function setRequestSubmissionId(request: FastifyRequest, submissionId: string): void {
  requestSubmissionIds.set(request, submissionId.toLowerCase());
}

export function getRequestSubmissionId(request: FastifyRequest): string | undefined {
  const attached = requestSubmissionIds.get(request);
  if (attached !== undefined) {
    return attached;
  }
  const params = request.params;
  if (typeof params === 'object' && params !== null && 'submissionId' in params) {
    const candidate = (params as Record<string, unknown>)['submissionId'];
    if (typeof candidate === 'string' && UUID_REGEX.test(candidate)) {
      return candidate.toLowerCase();
    }
  }
  return undefined;
}
