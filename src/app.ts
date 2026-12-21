import {
  SpanKind,
  SpanStatusCode,
  context,
  trace,
  type Context,
  type Span
} from '@opentelemetry/api';
import Fastify, {
  LogController,
  type FastifyBaseLogger,
  type FastifyInstance,
  type FastifyRequest
} from 'fastify';
import type { Logger } from 'pino';
import { resolveSqliteStore } from './middlewares/auth.middleware.js';
import { createServiceLogger } from './observability/logger.js';
import { createAppMetrics, type AppMetrics } from './observability/metrics.js';
import { getRequestSubmissionId } from './observability/request-context.js';
import { getMeter, getTracer } from './observability/telemetry.js';
import { activeTraceId } from './observability/trace-context.js';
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
  /** Custom pino logger instance (used by tests to capture structured output). */
  readonly logger?: Logger;
  /** Custom metrics recorder (defaults to global OpenTelemetry meter). */
  readonly metrics?: AppMetrics;
}

interface RequestSpanState {
  readonly span: Span;
  readonly ctx: Context;
  readonly startMs: number;
}

export function buildApp(deps: AppDependencies): FastifyInstance {
  const logger = deps.logger ?? createServiceLogger('leetkob-api');
  const appMetrics = deps.metrics ?? createAppMetrics(getMeter());
  const tracer = getTracer();
  const baseLogger: FastifyBaseLogger = logger;
  const app = Fastify({
    loggerInstance: baseLogger,
    logController: new LogController({ disableRequestLogging: true })
  });
  const requestSpans = new WeakMap<FastifyRequest, RequestSpanState>();
  const fullStore = resolveSqliteStore(deps.store);

  app.addHook('onRequest', (request, _reply, done) => {
    const route = request.routeOptions.url ?? 'unmatched';
    const span = tracer.startSpan(`HTTP ${request.method} ${route}`, {
      kind: SpanKind.SERVER,
      attributes: {
        'http.request.method': request.method,
        'http.route': route
      }
    });
    const nextCtx = trace.setSpan(context.active(), span);
    requestSpans.set(request, { span, ctx: nextCtx, startMs: Date.now() });
    context.with(nextCtx, () => {
      done();
    });
  });

  app.addHook('onResponse', (request, reply, done) => {
    const state = requestSpans.get(request);
    const route = request.routeOptions.url ?? 'unmatched';
    const statusCode = reply.statusCode;
    const durationMs = state ? Date.now() - state.startMs : 0;

    appMetrics.recordHttpRequest(request.method, route, statusCode);

    if (state) {
      state.span.setAttribute('http.route', route);
      state.span.setAttribute('http.response.status_code', statusCode);
      state.span.updateName(`HTTP ${request.method} ${route}`);
      if (statusCode >= 500) {
        state.span.setStatus({ code: SpanStatusCode.ERROR });
      }
      state.span.end();
    }

    const traceId = state ? activeTraceId(state.ctx) : undefined;
    const submissionId = getRequestSubmissionId(request);
    request.log.info(
      {
        method: request.method,
        route,
        statusCode,
        durationMs,
        ...(submissionId !== undefined ? { submissionId } : {}),
        ...(traceId !== undefined ? { traceId } : {})
      },
      'request completed'
    );
    done();
  });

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
