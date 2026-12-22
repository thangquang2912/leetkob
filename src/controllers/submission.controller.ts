import type { FastifyReply, FastifyRequest } from 'fastify';
import type { SqliteStore } from '../db/sqlite-store.js';
import {
  authenticateRequest,
  requireRole,
  requireSqliteStore
} from '../middlewares/auth.middleware.js';
import { setRequestSubmissionId } from '../observability/request-context.js';
import { activeTraceId, injectTraceparent } from '../observability/trace-context.js';
import {
  getSubmissionForPrincipal,
  listSubmissionsForLab,
  submitLabSolution
} from '../services/submission.service.js';
import type { TokenVerifier } from '../types.js';
import { sendProblem } from '../utils/errors.js';
import { trace } from '@opentelemetry/api';

export interface SubmissionControllerDeps {
  readonly fullStore: SqliteStore | undefined;
  readonly verifyToken: TokenVerifier;
}

export function createSubmissionController(deps: SubmissionControllerDeps) {
  return {
    submitSolution: (
      request: FastifyRequest<{ Params: { labId: string } }>,
      reply: FastifyReply
    ): FastifyReply => {
      const instance = request.raw.url ?? request.url;
      const principal = authenticateRequest(request, reply, deps.verifyToken);
      if (!principal) {
        return reply;
      }
      if (
        !requireRole(
          principal,
          ['student'],
          reply,
          instance,
          'Only students can submit solutions to a lab.'
        )
      ) {
        return reply;
      }
      const store = requireSqliteStore(deps.fullStore, reply, instance);
      if (!store) {
        return reply;
      }

      const activeSpan = trace.getActiveSpan();
      const traceparent = injectTraceparent();
      const result = submitLabSolution(
        store,
        principal,
        request.params.labId,
        request.body,
        traceparent,
        request.headers['idempotency-key']
      );
      if (!result.ok) {
        return sendProblem(reply, result.slug, result.detail, instance);
      }

      const { submission, replayed } = result.data;
      setRequestSubmissionId(request, submission.submissionId);
      if (activeSpan) {
        activeSpan.setAttribute('submission.id', submission.submissionId);
        activeSpan.setAttribute('leetkob.submission.replayed', replayed);
      }
      const traceId = activeTraceId();
      request.log.info(
        {
          submissionId: submission.submissionId,
          jobId: submission.jobId,
          labId: request.params.labId.toLowerCase(),
          ...(traceId !== undefined ? { traceId } : {})
        },
        replayed ? 'submission request replayed' : 'submission enqueued'
      );

      if (replayed) {
        reply.header('Idempotent-Replayed', 'true');
      }
      return reply.code(202).send(submission);
    },

    listByLab: (
      request: FastifyRequest<{ Params: { labId: string } }>,
      reply: FastifyReply
    ): FastifyReply => {
      const instance = request.raw.url ?? request.url;
      const principal = authenticateRequest(request, reply, deps.verifyToken);
      if (!principal) {
        return reply;
      }
      if (
        !requireRole(
          principal,
          ['ta', 'student'],
          reply,
          instance,
          'Only TAs and students can list lab submissions.'
        )
      ) {
        return reply;
      }
      const store = requireSqliteStore(deps.fullStore, reply, instance);
      if (!store) {
        return reply;
      }

      const result = listSubmissionsForLab(store, principal, request.params.labId);
      if (!result.ok) {
        return sendProblem(reply, result.slug, result.detail, instance);
      }

      return reply.code(200).header('Cache-Control', 'no-store').send({ submissions: result.data });
    },

    getById: (
      request: FastifyRequest<{ Params: { submissionId: string } }>,
      reply: FastifyReply
    ): FastifyReply => {
      const instance = request.raw.url ?? request.url;
      const principal = authenticateRequest(request, reply, deps.verifyToken);
      if (!principal) {
        return reply;
      }
      if (
        !requireRole(
          principal,
          ['ta', 'student'],
          reply,
          instance,
          'Only TAs and students can inspect submissions.'
        )
      ) {
        return reply;
      }
      const store = requireSqliteStore(deps.fullStore, reply, instance);
      if (!store) {
        return reply;
      }

      const result = getSubmissionForPrincipal(store, principal, request.params.submissionId);
      if (!result.ok) {
        return sendProblem(reply, result.slug, result.detail, instance);
      }

      return reply.code(200).header('Cache-Control', 'no-store').send(result.data);
    }
  };
}
