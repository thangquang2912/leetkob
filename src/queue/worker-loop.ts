import { SpanStatusCode, context } from '@opentelemetry/api';
import type { Logger } from 'pino';
import type { ConstraintCheckerFn, SandboxJudgeFn } from '../contracts.js';
import type { AcceptedReviewEntryInput, SqliteStore } from '../db/sqlite-store.js';
import { safeErrorInfo } from '../observability/logger.js';
import type { AppMetrics } from '../observability/metrics.js';
import { getTracer } from '../observability/telemetry.js';
import { activeTraceId, extractTraceContext } from '../observability/trace-context.js';

export interface WorkerDependencies {
  readonly store: SqliteStore;
  readonly judgeCpp: SandboxJudgeFn;
  readonly checkConstraints: ConstraintCheckerFn;
  readonly workerId?: string;
  readonly labCostCapUsd?: number;
  readonly modelOff?: boolean;
  readonly logger?: Logger;
  readonly metrics?: AppMetrics;
}

export interface WorkerLoopHandle {
  stop(): Promise<void>;
}

export async function processNextJob(deps: WorkerDependencies): Promise<boolean> {
  const workerId = deps.workerId ?? `worker-${String(process.pid)}`;
  const job = deps.store.claimNextQueuedJob(workerId);
  if (!job) {
    return false;
  }

  const tracer = getTracer();
  const traceparent = deps.store.getJobTraceparent(job.jobId);
  const parentCtx = extractTraceContext(traceparent);

  await context.with(parentCtx, async () => {
    const claimedAtMs = Date.now();
    const createdAtMs = Date.parse(job.createdAt);
    if (Number.isFinite(createdAtMs)) {
      const queueSpan = tracer.startSpan(
        'queue.wait',
        {
          startTime: Math.min(createdAtMs, claimedAtMs),
          attributes: {
            'submission.id': job.submissionId,
            'job.id': job.jobId,
            'worker.id': workerId
          }
        },
        parentCtx
      );
      queueSpan.end(claimedAtMs);
    }

    const traceId = activeTraceId(parentCtx);
    let labIdForLog: string | undefined;
    let submittedAtMs: number | undefined = Number.isFinite(createdAtMs) ? createdAtMs : undefined;

    try {
      const submission = deps.store.getSubmissionById(job.submissionId);
      if (!submission) {
        throw new Error(`Submission '${job.submissionId}' not found for job '${job.jobId}'`);
      }
      labIdForLog = submission.labId;
      const parsedSubmittedAt = Date.parse(submission.submittedAt);
      if (Number.isFinite(parsedSubmittedAt)) {
        submittedAtMs = parsedSubmittedAt;
      }

      deps.logger?.info(
        {
          submissionId: submission.submissionId,
          labId: submission.labId,
          jobId: job.jobId,
          workerId,
          ...(traceId !== undefined ? { traceId } : {})
        },
        'job claimed'
      );

      const lab = deps.store.getLabDetail(submission.labId);
      if (!lab) {
        throw new Error(
          `Lab '${submission.labId}' not found for submission '${submission.submissionId}'`
        );
      }

      const sandboxStartedMs = Date.now();
      const judgeResult = await tracer.startActiveSpan(
        'sandbox.judge',
        {
          attributes: {
            'submission.id': submission.submissionId,
            'lab.id': lab.labId
          }
        },
        async (span) => {
          try {
            const res = await deps.judgeCpp({
              sourceCode: submission.sourceCode,
              tests: lab.tests,
              cpuTimeLimitMs: lab.cpuTimeLimitMs,
              memoryLimitMb: lab.memoryLimitMb
            });
            span.setAttribute('leetkob.judge.verdict', res.verdict);
            return res;
          } finally {
            span.end();
          }
        }
      );
      const sandboxDurationMs = Date.now() - sandboxStartedMs;
      deps.metrics?.recordSandboxDuration(sandboxDurationMs / 1000, judgeResult.verdict);
      deps.logger?.info(
        {
          submissionId: submission.submissionId,
          labId: lab.labId,
          jobId: job.jobId,
          verdict: judgeResult.verdict,
          durationMs: sandboxDurationMs,
          ...(traceId !== undefined ? { traceId } : {})
        },
        'sandbox judge completed'
      );

      const nonAcVerdict = judgeResult.verdict;
      if (nonAcVerdict !== 'AC') {
        tracer.startActiveSpan(
          'db.save_verdict',
          {
            attributes: {
              'submission.id': submission.submissionId,
              'leetkob.judge.verdict': nonAcVerdict
            }
          },
          (span) => {
            try {
              deps.store.saveJudgeOnlyResult({
                jobId: job.jobId,
                submissionId: submission.submissionId,
                judgeVerdict: nonAcVerdict,
                testResults: judgeResult.testResults,
                ...(judgeResult.compileOutput !== undefined
                  ? { compileOutput: judgeResult.compileOutput }
                  : {})
              });
            } finally {
              span.end();
            }
          }
        );

        if (submittedAtMs !== undefined) {
          deps.metrics?.recordEndToEndDuration((Date.now() - submittedAtMs) / 1000, nonAcVerdict);
        }
        deps.logger?.info(
          {
            submissionId: submission.submissionId,
            labId: lab.labId,
            jobId: job.jobId,
            judgeVerdict: nonAcVerdict,
            ...(traceId !== undefined ? { traceId } : {})
          },
          'verdict saved'
        );
        return;
      }

      const currentLabCostUsd = deps.store.getLabTotalLlmCostUsd(lab.labId);
      const checkerResult = await deps.checkConstraints({
        submissionId: submission.submissionId,
        labId: lab.labId,
        statement: lab.statement,
        sourceCode: submission.sourceCode,
        constraints: lab.constraints,
        currentLabCostUsd,
        ...(deps.labCostCapUsd !== undefined ? { labCostCapUsd: deps.labCostCapUsd } : {}),
        ...(deps.modelOff !== undefined ? { modelOff: deps.modelOff } : {})
      });

      // Every violation and every unsure goes to the TA. The random 10% of pass verdicts is drawn by
      // the server over the whole lab when the TA presses Publish (store.publishLab), so the first
      // submissions are not favoured and the sample size is exactly ceil(10%).
      const reviewEntries: AcceptedReviewEntryInput[] = [];
      for (const v of checkerResult.verdicts) {
        if (v.verdict === 'violation' || v.verdict === 'unsure') {
          reviewEntries.push({ constraintId: v.constraintId, reason: v.verdict });
        }
      }

      tracer.startActiveSpan(
        'db.save_verdict',
        {
          attributes: {
            'submission.id': submission.submissionId,
            'leetkob.judge.verdict': 'AC',
            'leetkob.verdict.count': checkerResult.verdicts.length
          }
        },
        (span) => {
          try {
            deps.store.saveAcceptedEvaluation({
              jobId: job.jobId,
              labId: lab.labId,
              submissionId: submission.submissionId,
              testResults: judgeResult.testResults,
              verdicts: checkerResult.verdicts,
              reviewEntries,
              callLogs: checkerResult.callLogs
            });
          } finally {
            span.end();
          }
        }
      );

      for (const v of checkerResult.verdicts) {
        deps.metrics?.recordVerdict(v.verdict, v.decidedBy);
      }
      if (submittedAtMs !== undefined) {
        deps.metrics?.recordEndToEndDuration((Date.now() - submittedAtMs) / 1000, 'AC');
      }
      deps.logger?.info(
        {
          submissionId: submission.submissionId,
          labId: lab.labId,
          jobId: job.jobId,
          judgeVerdict: 'AC',
          verdictCount: checkerResult.verdicts.length,
          reviewCount: reviewEntries.length,
          ...(traceId !== undefined ? { traceId } : {})
        },
        'verdict saved'
      );
    } catch (err) {
      const safeErr = safeErrorInfo(err);
      const activeSpan = tracer.startSpan('job.error', {
        attributes: {
          'submission.id': job.submissionId,
          'error.type': safeErr.errorType
        }
      });
      activeSpan.setStatus({ code: SpanStatusCode.ERROR, message: safeErr.errorType });
      activeSpan.end();

      const message = err instanceof Error ? err.message : 'Unknown worker error';
      deps.store.markJobFailed(job.jobId, job.submissionId, message);
      if (submittedAtMs !== undefined) {
        deps.metrics?.recordEndToEndDuration((Date.now() - submittedAtMs) / 1000, 'error');
      }
      deps.logger?.error(
        {
          submissionId: job.submissionId,
          ...(labIdForLog !== undefined ? { labId: labIdForLog } : {}),
          jobId: job.jobId,
          ...safeErr,
          ...(traceId !== undefined ? { traceId } : {})
        },
        'job failed'
      );
    }
  });

  return true;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function startWorkerLoop(
  deps: WorkerDependencies & { readonly pollIntervalMs?: number }
): WorkerLoopHandle {
  const pollIntervalMs = deps.pollIntervalMs ?? 250;
  deps.store.requeueRunningJobs();

  const state = { stopping: false };
  const isStopping = (): boolean => state.stopping;

  const loopPromise = (async () => {
    while (!isStopping()) {
      const processed = await processNextJob(deps);
      if (!processed && !isStopping()) {
        await sleep(pollIntervalMs);
      }
    }
  })();

  return {
    async stop(): Promise<void> {
      state.stopping = true;
      await loopPromise;
    }
  };
}
