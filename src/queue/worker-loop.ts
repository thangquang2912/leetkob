import type { ConstraintCheckerFn, SandboxJudgeFn } from '../contracts.js';
import type { AcceptedReviewEntryInput, SqliteStore } from '../db/sqlite-store.js';

export interface WorkerDependencies {
  readonly store: SqliteStore;
  readonly judgeCpp: SandboxJudgeFn;
  readonly checkConstraints: ConstraintCheckerFn;
  readonly workerId?: string;
  readonly labCostCapUsd?: number;
  readonly modelOff?: boolean;
  readonly samplePassRate?: number;
  readonly randomFn?: () => number;
}

export interface WorkerLoopHandle {
  stop(): Promise<void>;
}

const DEFAULT_SAMPLE_PASS_RATE = 0.1;

export async function processNextJob(deps: WorkerDependencies): Promise<boolean> {
  const workerId = deps.workerId ?? `worker-${String(process.pid)}`;
  const job = deps.store.claimNextQueuedJob(workerId);
  if (!job) {
    return false;
  }

  try {
    const submission = deps.store.getSubmissionById(job.submissionId);
    if (!submission) {
      throw new Error(`Submission '${job.submissionId}' not found for job '${job.jobId}'`);
    }

    const lab = deps.store.getLabDetail(submission.labId);
    if (!lab) {
      throw new Error(
        `Lab '${submission.labId}' not found for submission '${submission.submissionId}'`
      );
    }

    const judgeResult = await deps.judgeCpp({
      sourceCode: submission.sourceCode,
      tests: lab.tests,
      cpuTimeLimitMs: lab.cpuTimeLimitMs,
      memoryLimitMb: lab.memoryLimitMb
    });

    if (judgeResult.verdict !== 'AC') {
      deps.store.saveJudgeOnlyResult({
        jobId: job.jobId,
        submissionId: submission.submissionId,
        judgeVerdict: judgeResult.verdict,
        testResults: judgeResult.testResults,
        ...(judgeResult.compileOutput !== undefined
          ? { compileOutput: judgeResult.compileOutput }
          : {})
      });
      return true;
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

    const samplePassRate = deps.samplePassRate ?? DEFAULT_SAMPLE_PASS_RATE;
    const randomFn = deps.randomFn ?? Math.random;
    let labHasSampledPass = deps.store.hasSampledPassForLab(lab.labId);
    const reviewEntries: AcceptedReviewEntryInput[] = [];

    for (const v of checkerResult.verdicts) {
      if (v.verdict === 'violation' || v.verdict === 'unsure') {
        reviewEntries.push({ constraintId: v.constraintId, reason: v.verdict });
      } else if (samplePassRate > 0) {
        const shouldSample = !labHasSampledPass || randomFn() < samplePassRate;
        if (shouldSample) {
          labHasSampledPass = true;
          reviewEntries.push({ constraintId: v.constraintId, reason: 'sampled_pass' });
        }
      }
    }

    deps.store.saveAcceptedEvaluation({
      jobId: job.jobId,
      labId: lab.labId,
      submissionId: submission.submissionId,
      testResults: judgeResult.testResults,
      verdicts: checkerResult.verdicts,
      reviewEntries,
      callLogs: checkerResult.callLogs
    });
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown worker error';
    deps.store.markJobFailed(job.jobId, job.submissionId, message);
    return true;
  }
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
