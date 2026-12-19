import Fastify, { type FastifyInstance } from 'fastify';
import { resolveSqliteStore } from './middlewares/auth.middleware.js';
import { registerRoutes } from './routes/index.js';
import type { PassSampleOptions } from './queue/pass-sample.js';
import type { ReviewQueueStore, TokenVerifier } from './types.js';

export type { StudentPublishedDeductionDto, StudentSubmissionDto } from './utils/student-mapper.js';

export interface AppDependencies {
  readonly store: ReviewQueueStore;
  readonly verifyToken: TokenVerifier;
  readonly staticDir?: string;
  readonly passSample?: PassSampleOptions;
  /** Path of version.json; defaults to the repository root. Tests point it at a temp file. */
  readonly versionFile?: string;
  /** Whether a TA may reopen a rejected appeal; true by default. */
  readonly appealReopenEnabled?: boolean;
}

export function buildApp(deps: AppDependencies): FastifyInstance {
  const app = Fastify({ logger: false });
  const fullStore = resolveSqliteStore(deps.store);

  registerRoutes(app, {
    store: deps.store,
    fullStore,
    verifyToken: deps.verifyToken,
    ...(deps.staticDir !== undefined ? { staticDir: deps.staticDir } : {}),
    ...(deps.passSample !== undefined ? { passSample: deps.passSample } : {}),
    ...(deps.versionFile !== undefined ? { versionFile: deps.versionFile } : {}),
    ...(deps.appealReopenEnabled !== undefined
      ? { appealReopenEnabled: deps.appealReopenEnabled }
      : {})
  });

  return app;
}
