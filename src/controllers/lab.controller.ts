import type { FastifyReply, FastifyRequest } from 'fastify';
import type { SqliteStore } from '../db/sqlite-store.js';
import {
  authenticateRequest,
  requireRole,
  requireSqliteStore
} from '../middlewares/auth.middleware.js';
import {
  createLabForTa,
  getLabForPrincipal,
  getLabStatsForTa,
  listLabsForPrincipal
} from '../services/lab.service.js';
import type { TokenVerifier } from '../types.js';
import { sendProblem } from '../utils/errors.js';

export interface LabControllerDeps {
  readonly fullStore: SqliteStore | undefined;
  readonly verifyToken: TokenVerifier;
}

export function createLabController(deps: LabControllerDeps) {
  return {
    listLabs: (request: FastifyRequest, reply: FastifyReply): FastifyReply => {
      const instance = request.raw.url ?? request.url;
      const principal = authenticateRequest(request, reply, deps.verifyToken);
      if (!principal) {
        return reply;
      }
      const store = requireSqliteStore(deps.fullStore, reply, instance);
      if (!store) {
        return reply;
      }

      return reply.code(200).send({ labs: listLabsForPrincipal(store, principal) });
    },

    createLab: (request: FastifyRequest, reply: FastifyReply): FastifyReply => {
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
          'Only teaching assistants (role "ta") can create labs.'
        )
      ) {
        return reply;
      }
      const store = requireSqliteStore(deps.fullStore, reply, instance);
      if (!store) {
        return reply;
      }

      const result = createLabForTa(store, principal, request.body);
      if (!result.ok) {
        return sendProblem(reply, result.slug, result.detail, instance);
      }

      return reply.code(201).send(result.data);
    },

    getLab: (
      request: FastifyRequest<{ Params: { labId: string } }>,
      reply: FastifyReply
    ): FastifyReply => {
      const instance = request.raw.url ?? request.url;
      const principal = authenticateRequest(request, reply, deps.verifyToken);
      if (!principal) {
        return reply;
      }
      const store = requireSqliteStore(deps.fullStore, reply, instance);
      if (!store) {
        return reply;
      }

      const result = getLabForPrincipal(store, principal, request.params.labId);
      if (!result.ok) {
        return sendProblem(reply, result.slug, result.detail, instance);
      }

      return reply.code(200).send(result.data);
    },

    getStats: (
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
          ['ta'],
          reply,
          instance,
          'Only TAs of the class can read lab stats.'
        )
      ) {
        return reply;
      }
      const store = requireSqliteStore(deps.fullStore, reply, instance);
      if (!store) {
        return reply;
      }

      const result = getLabStatsForTa(store, principal, request.params.labId);
      if (!result.ok) {
        return sendProblem(reply, result.slug, result.detail, instance);
      }

      return reply.code(200).header('Cache-Control', 'no-store').send(result.data);
    }
  };
}
