import Fastify, { type FastifyInstance } from 'fastify';
import { resolveSqliteStore } from './middlewares/auth.middleware.js';
import { registerRoutes } from './routes/index.js';
import type { ReviewQueueStore, TokenVerifier } from './types.js';

export type { StudentPublishedDeductionDto, StudentSubmissionDto } from './utils/student-mapper.js';

export interface AppDependencies {
  readonly store: ReviewQueueStore;
  readonly verifyToken: TokenVerifier;
  readonly staticDir?: string;
}

export function buildApp(deps: AppDependencies): FastifyInstance {
  const app = Fastify({ logger: false });
  const fullStore = resolveSqliteStore(deps.store);

  registerRoutes(app, {
    store: deps.store,
    fullStore,
    verifyToken: deps.verifyToken,
    ...(deps.staticDir !== undefined ? { staticDir: deps.staticDir } : {})
  });

  return app;
}
