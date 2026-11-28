import type { FastifyReply, FastifyRequest } from 'fastify';
import type { SqliteStore } from '../db/sqlite-store.js';
import {
  authenticateRequest,
  requireRole,
  requireSqliteStore
} from '../middlewares/auth.middleware.js';
import {
  addMemberToClass,
  createClassForAdmin,
  listClassesForPrincipal
} from '../services/class.service.js';
import type { TokenVerifier } from '../types.js';
import { sendProblem } from '../utils/errors.js';

export interface ClassControllerDeps {
  readonly fullStore: SqliteStore | undefined;
  readonly verifyToken: TokenVerifier;
}

export function createClassController(deps: ClassControllerDeps) {
  return {
    listClasses: (request: FastifyRequest, reply: FastifyReply): FastifyReply => {
      const instance = request.raw.url ?? request.url;
      const principal = authenticateRequest(request, reply, deps.verifyToken);
      if (!principal) {
        return reply;
      }
      const store = requireSqliteStore(deps.fullStore, reply, instance);
      if (!store) {
        return reply;
      }

      return reply.code(200).send({ classes: listClassesForPrincipal(store, principal) });
    },

    createClass: (request: FastifyRequest, reply: FastifyReply): FastifyReply => {
      const instance = request.raw.url ?? request.url;
      const principal = authenticateRequest(request, reply, deps.verifyToken);
      if (!principal) {
        return reply;
      }
      if (!requireRole(principal, ['admin'], reply, instance, 'Only admins can create classes.')) {
        return reply;
      }
      const store = requireSqliteStore(deps.fullStore, reply, instance);
      if (!store) {
        return reply;
      }

      const result = createClassForAdmin(store, request.body);
      if (!result.ok) {
        return sendProblem(reply, result.slug, result.detail, instance);
      }

      return reply.code(201).send(result.data);
    },

    addMember: (
      request: FastifyRequest<{ Params: { classId: string } }>,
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
          ['admin', 'ta'],
          reply,
          instance,
          'Students cannot manage class members.'
        )
      ) {
        return reply;
      }
      const store = requireSqliteStore(deps.fullStore, reply, instance);
      if (!store) {
        return reply;
      }

      const result = addMemberToClass(store, principal, request.params.classId, request.body);
      if (!result.ok) {
        return sendProblem(reply, result.slug, result.detail, instance);
      }

      return reply.code(200).send(result.data);
    }
  };
}
