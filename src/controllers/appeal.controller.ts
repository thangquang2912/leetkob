import type { FastifyReply, FastifyRequest } from 'fastify';
import type { SqliteStore } from '../db/sqlite-store.js';
import {
  authenticateRequest,
  requireRole,
  requireSqliteStore
} from '../middlewares/auth.middleware.js';
import {
  decideAppeal,
  listLabAppeals,
  openAppeal,
  reopenAppeal
} from '../services/appeal.service.js';
import type { ServiceResult } from '../services/types.js';
import type { Principal, TokenVerifier } from '../types.js';
import { sendProblem } from '../utils/errors.js';

export interface AppealControllerDeps {
  readonly fullStore: SqliteStore | undefined;
  readonly verifyToken: TokenVerifier;
  /** Whether a TA may reopen a rejected appeal; true by default. */
  readonly appealReopenEnabled?: boolean;
}

type LabRequest = FastifyRequest<{ Params: { labId: string } }>;
type SubmissionRequest = FastifyRequest<{ Params: { submissionId: string } }>;
type AppealRequest = FastifyRequest<{ Params: { appealId: string } }>;

export function createAppealController(deps: AppealControllerDeps) {
  function handle(
    request: Pick<FastifyRequest, 'raw' | 'url' | 'headers'>,
    reply: FastifyReply,
    role: 'student' | 'ta',
    successStatus: 200 | 201,
    action: (store: SqliteStore, principal: Principal) => ServiceResult<unknown>
  ): FastifyReply {
    const instance = request.raw.url ?? request.url;
    const principal = authenticateRequest(request as FastifyRequest, reply, deps.verifyToken);
    if (!principal) {
      return reply;
    }
    const detail =
      role === 'student'
        ? 'Only students can appeal a deduction.'
        : 'Only teaching assistants (role "ta") can review appeals.';
    if (!requireRole(principal, [role], reply, instance, detail)) {
      return reply;
    }
    const store = requireSqliteStore(deps.fullStore, reply, instance);
    if (!store) {
      return reply;
    }
    const result = action(store, principal);
    if (!result.ok) {
      return sendProblem(reply, result.slug, result.detail, instance);
    }
    return reply.code(successStatus).header('Cache-Control', 'no-store').send(result.data);
  }

  return {
    open: (request: SubmissionRequest, reply: FastifyReply): FastifyReply =>
      handle(request, reply, 'student', 201, (store, principal) =>
        openAppeal(store, principal, request.params.submissionId, request.body)
      ),

    listByLab: (request: LabRequest, reply: FastifyReply): FastifyReply =>
      handle(request, reply, 'ta', 200, (store, principal) => {
        const result = listLabAppeals(store, principal, request.params.labId);
        return result.ok ? { ok: true, data: { appeals: result.data } } : result;
      }),

    decide: (request: AppealRequest, reply: FastifyReply): FastifyReply =>
      handle(request, reply, 'ta', 200, (store, principal) =>
        decideAppeal(store, principal, request.params.appealId, request.body)
      ),

    reopen: (request: AppealRequest, reply: FastifyReply): FastifyReply =>
      handle(request, reply, 'ta', 200, (store, principal) =>
        reopenAppeal(
          store,
          principal,
          request.params.appealId,
          request.body,
          deps.appealReopenEnabled ?? true
        )
      )
  };
}
