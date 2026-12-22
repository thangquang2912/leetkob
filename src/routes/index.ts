import type { FastifyInstance } from 'fastify';
import { createAppealController } from '../controllers/appeal.controller.js';
import { createAuthController } from '../controllers/auth.controller.js';
import { createClassController } from '../controllers/class.controller.js';
import { createLabController } from '../controllers/lab.controller.js';
import { createReviewQueueController } from '../controllers/review-queue.controller.js';
import { createSubmissionController } from '../controllers/submission.controller.js';
import type { SqliteStore } from '../db/sqlite-store.js';
import type { PassSampleOptions } from '../queue/pass-sample.js';
import type { ReviewQueueStore, TokenVerifier } from '../types.js';
import { readVersionInfo } from '../version.js';
import { registerStaticRoutes } from './static.js';

export interface RouteContext {
  readonly store: ReviewQueueStore;
  readonly fullStore: SqliteStore | undefined;
  readonly verifyToken: TokenVerifier;
  readonly staticDir?: string;
  readonly passSample?: PassSampleOptions;
  readonly versionFile?: string;
  readonly appealReopenEnabled?: boolean;
}

export function registerRoutes(app: FastifyInstance, ctx: RouteContext): void {
  const auth = createAuthController(ctx);
  const classes = createClassController(ctx);
  const labs = createLabController(ctx);
  const submissions = createSubmissionController(ctx);
  const reviewQueue = createReviewQueueController(ctx);
  const appeals = createAppealController(ctx);

  registerStaticRoutes(app, ctx.staticDir);

  app.get('/health', (_request, reply) => reply.code(200).send({ status: 'ok' }));
  app.get('/version', (_request, reply) =>
    reply.code(200).header('Cache-Control', 'no-store').send(readVersionInfo(ctx.versionFile))
  );

  app.post('/auth/login', auth.login);
  app.get('/auth/me', auth.me);

  app.get('/classes', classes.listClasses);
  app.post('/classes', classes.createClass);
  app.post('/classes/:classId/members', classes.addMember);

  app.get('/labs', labs.listLabs);
  app.post('/labs', labs.createLab);
  app.get('/labs/:labId', labs.getLab);
  app.get('/labs/:labId/stats', labs.getStats);

  app.post('/labs/:labId/submissions', submissions.submitSolution);
  app.get('/labs/:labId/submissions', submissions.listByLab);
  app.get('/submissions/:submissionId', submissions.getById);

  app.get('/labs/:labId/review-queue', reviewQueue.listReviewQueue);
  app.get('/v1/labs/:labId/review-queue', reviewQueue.listReviewQueue);
  app.post('/labs/:labId/review-queue/:reviewId/decision', reviewQueue.submitDecision);
  app.post('/labs/:labId/publish', reviewQueue.publishLab);

  app.post('/submissions/:submissionId/appeals', appeals.open);
  app.get('/labs/:labId/appeals', appeals.listByLab);
  app.post('/appeals/:appealId/decision', appeals.decide);
  app.post('/appeals/:appealId/reopen', appeals.reopen);
}
