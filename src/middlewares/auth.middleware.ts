import type { FastifyReply, FastifyRequest } from 'fastify';
import { SqliteStore } from '../db/sqlite-store.js';
import type { Principal, ReviewQueueStore, TokenVerifier, UserRole } from '../types.js';
import { extractBearerToken } from '../utils/auth.js';
import { sendProblem } from '../utils/errors.js';

export function authenticateRequest(
  request: FastifyRequest,
  reply: FastifyReply,
  verifyToken: TokenVerifier
): Principal | undefined {
  const instance = request.raw.url ?? request.url;
  const token = extractBearerToken(request.headers.authorization);
  if (!token) {
    void sendProblem(
      reply,
      'unauthenticated',
      'Missing or malformed Authorization Bearer token.',
      instance
    );
    return undefined;
  }

  const principal = verifyToken(token);
  if (!principal) {
    void sendProblem(
      reply,
      'unauthenticated',
      'Invalid or expired authentication token.',
      instance
    );
    return undefined;
  }

  return principal;
}

export function requireRole(
  principal: Principal,
  allowedRoles: readonly UserRole[],
  reply: FastifyReply,
  instance: string,
  detail: string
): boolean {
  if (!allowedRoles.includes(principal.role)) {
    void sendProblem(reply, 'role-forbidden', detail, instance);
    return false;
  }
  return true;
}

export function resolveSqliteStore(store: ReviewQueueStore): SqliteStore | undefined {
  return store instanceof SqliteStore ? store : undefined;
}

export function requireSqliteStore(
  fullStore: SqliteStore | undefined,
  reply: FastifyReply,
  instance: string
): SqliteStore | undefined {
  if (!fullStore) {
    void sendProblem(
      reply,
      'internal-error',
      'Persistent store is not configured on this server instance.',
      instance
    );
    return undefined;
  }
  return fullStore;
}
