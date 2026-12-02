import type { FastifyReply, FastifyRequest } from 'fastify';
import type { SqliteStore } from '../db/sqlite-store.js';
import {
  authenticateRequest,
  requireRole,
  requireSqliteStore
} from '../middlewares/auth.middleware.js';
import {
  decideReviewItem,
  getReviewQueuePage,
  publishLabMarks
} from '../services/review-queue.service.js';
import type { PassSampleOptions } from '../queue/pass-sample.js';
import type { ReviewQueueStore, TokenVerifier } from '../types.js';
import { sendProblem } from '../utils/errors.js';

export interface ReviewQueueControllerDeps {
  readonly store: ReviewQueueStore;
  readonly fullStore: SqliteStore | undefined;
  readonly verifyToken: TokenVerifier;
  /** How Publish draws the random pass sample (Math.random, 10% by default; seeded in tests). */
  readonly passSample?: PassSampleOptions;
}

export function createReviewQueueController(deps: ReviewQueueControllerDeps) {
  return {
    listReviewQueue: async (
      request: FastifyRequest<{ Params: { labId: string } }>,
      reply: FastifyReply
    ): Promise<FastifyReply> => {
      const instance = request.raw.url ?? request.url;
      // Step 1: Authentication
      const principal = authenticateRequest(request, reply, deps.verifyToken);
      if (!principal) {
        return reply;
      }
      // Step 2: Role check (TA only)
      if (
        !requireRole(
          principal,
          ['ta'],
          reply,
          instance,
          'Only teaching assistants (role "ta") are permitted to access the review queue.'
        )
      ) {
        return reply;
      }

      const result = await getReviewQueuePage(
        deps.store,
        deps.fullStore,
        principal,
        request.params.labId,
        instance
      );
      if (!result.ok) {
        return sendProblem(reply, result.slug, result.detail, instance);
      }

      return reply
        .code(200)
        .header('Cache-Control', 'no-store')
        .header('Content-Type', 'application/json; charset=utf-8')
        .send(result.data);
    },

    submitDecision: async (
      request: FastifyRequest<{ Params: { labId: string; reviewId: string } }>,
      reply: FastifyReply
    ): Promise<FastifyReply> => {
      const instance = request.raw.url ?? request.url;
      const principal = authenticateRequest(request, reply, deps.verifyToken);
      if (!principal) {
        return reply;
      }
      if (
        !requireRole(
          principal,
          ['ta'],
          reply,
          instance,
          'Only teaching assistants (role "ta") can decide review items.'
        )
      ) {
        return reply;
      }
      const store = requireSqliteStore(deps.fullStore, reply, instance);
      if (!store) {
        return reply;
      }

      const result = await decideReviewItem(
        store,
        principal,
        request.params.labId,
        request.params.reviewId,
        request.body
      );
      if (!result.ok) {
        return sendProblem(reply, result.slug, result.detail, instance);
      }

      return reply.code(200).send(result.data);
    },

    publishLab: async (
      request: FastifyRequest<{ Params: { labId: string } }>,
      reply: FastifyReply
    ): Promise<FastifyReply> => {
      const instance = request.raw.url ?? request.url;
      const principal = authenticateRequest(request, reply, deps.verifyToken);
      if (!principal) {
        return reply;
      }
      if (
        !requireRole(
          principal,
          ['ta'],
          reply,
          instance,
          'Only teaching assistants (role "ta") can publish lab marks.'
        )
      ) {
        return reply;
      }
      const store = requireSqliteStore(deps.fullStore, reply, instance);
      if (!store) {
        return reply;
      }

      const result = await publishLabMarks(store, principal, request.params.labId, deps.passSample);
      if (!result.ok) {
        return sendProblem(reply, result.slug, result.detail, instance);
      }

      return reply.code(200).send(result.data);
    }
  };
}
