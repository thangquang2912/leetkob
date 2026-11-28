import type { FastifyReply, FastifyRequest } from 'fastify';
import type { SqliteStore } from '../db/sqlite-store.js';
import { authenticateRequest, requireSqliteStore } from '../middlewares/auth.middleware.js';
import { getUserProfile, loginUser } from '../services/auth.service.js';
import type { TokenVerifier } from '../types.js';
import { sendProblem } from '../utils/errors.js';

export interface AuthControllerDeps {
  readonly fullStore: SqliteStore | undefined;
  readonly verifyToken: TokenVerifier;
}

export function createAuthController(deps: AuthControllerDeps) {
  return {
    login: (request: FastifyRequest, reply: FastifyReply): FastifyReply => {
      const instance = request.raw.url ?? request.url;
      const store = requireSqliteStore(deps.fullStore, reply, instance);
      if (!store) {
        return reply;
      }

      const result = loginUser(store, request.body);
      if (!result.ok) {
        return sendProblem(reply, result.slug, result.detail, instance);
      }

      return reply.code(200).header('Cache-Control', 'no-store').send(result.data);
    },

    me: (request: FastifyRequest, reply: FastifyReply): FastifyReply => {
      const principal = authenticateRequest(request, reply, deps.verifyToken);
      if (!principal) {
        return reply;
      }

      return reply
        .code(200)
        .header('Cache-Control', 'no-store')
        .send(getUserProfile(principal, deps.fullStore));
    }
  };
}
