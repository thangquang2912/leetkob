import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AggregationTemporality,
  DataPointType,
  MeterProvider,
  MetricReader
} from '@opentelemetry/sdk-metrics';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConstraintCheckerFn, SandboxJudgeFn } from '../src/contracts.js';
import { SqliteStore } from '../src/db/sqlite-store.js';
import {
  END_TO_END_DURATION_BUCKETS_SECONDS,
  METRIC_NAMES,
  createAppMetrics,
  createHistogramViews,
  registerDbObservableGauges
} from '../src/observability/metrics.js';
import { processNextJob } from '../src/queue/worker-loop.js';

class TestMetricReader extends MetricReader {
  constructor() {
    super({
      aggregationTemporalitySelector: () => AggregationTemporality.CUMULATIVE
    });
  }

  protected async onForceFlush(): Promise<void> {
    await Promise.resolve();
  }

  protected async onShutdown(): Promise<void> {
    await Promise.resolve();
  }
}

describe('Observability metrics and DB queue/cost gauges', () => {
  let tempDir: string;
  let store: SqliteStore;
  let studentId: string;
  let labId: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'leetkob-obs-metrics-'));
    store = new SqliteStore(join(tempDir, 'leetkob.db'));

    const ta = store.createUser({
      username: 'ta-m',
      passwordHash: 'hash',
      role: 'ta',
      displayName: 'TA M'
    });
    const student = store.createUser({
      username: 'student-m',
      passwordHash: 'hash',
      role: 'student',
      displayName: 'Student M'
    });
    studentId = student.userId;

    const cls = store.createClass({ name: 'METRICS-A' });
    store.addClassMember(cls.classId, ta.userId, 'ta');
    store.addClassMember(cls.classId, studentId, 'student');

    const lab = store.createLab({
      classId: cls.classId,
      title: 'Metrics Lab',
      statement: 'Sort.',
      createdBy: ta.userId,
      tests: [{ testIndex: 1, input: '', expectedOutput: '' }],
      constraints: [{ id: 'C1', text: 'Keep it clean.', deduction: 2 }]
    });
    labId = lab.labId;
  });

  afterEach(() => {
    store.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('includes a 60-second SLO bucket on end-to-end duration histogram', () => {
    expect(END_TO_END_DURATION_BUCKETS_SECONDS).toContain(60);
    const view = createHistogramViews().find(
      (v) => v.instrumentName === METRIC_NAMES.endToEndDurationSeconds
    );
    expect(view).toBeDefined();
  });

  it('reads queue depth, oldest job age, and lab model cost from SQLite', async () => {
    expect(store.getQueueMetrics()).toEqual({ depth: 0, oldestAgeSeconds: 0 });
    expect(store.getLabModelCosts()).toEqual([]);

    const first = store.createSubmissionAndEnqueueJob({
      labId,
      studentId,
      sourceCode: 'int main() { return 0; }'
    });
    store.createSubmissionAndEnqueueJob({
      labId,
      studentId,
      sourceCode: 'int main() { return 1; }'
    });

    const nowMs = Date.parse(first.submittedAt) + 75_000;
    const queue = store.getQueueMetrics(nowMs);
    expect(queue.depth).toBe(2);
    expect(queue.oldestAgeSeconds).toBeGreaterThanOrEqual(74);

    const claimed = store.claimNextQueuedJob('worker-test');
    expect(claimed).toBeDefined();
    if (!claimed) {
      throw new Error('Expected a queued job to be claimed');
    }
    store.saveAcceptedEvaluation({
      jobId: claimed.jobId,
      labId,
      submissionId: claimed.submissionId,
      testResults: [{ testIndex: 1, verdict: 'AC', timeMs: 10 }],
      verdicts: [{ constraintId: 'C1', verdict: 'pass', evidence: [], decidedBy: 'model' }],
      reviewEntries: [],
      callLogs: [
        {
          timestamp: new Date().toISOString(),
          solution: claimed.submissionId,
          constraintsSent: ['C1'],
          prompt: 'prompt',
          model: 'gemini-3.1-flash-lite',
          providerRequestId: 'req-1',
          promptTokens: 100,
          outputTokens: 20,
          latencyMs: 500,
          estimatedCostUsd: 0.0025
        }
      ]
    });

    expect(store.getLabModelCosts()).toEqual([{ labId, totalCostUsd: 0.0025 }]);

    const reader = new TestMetricReader();
    const meterProvider = new MeterProvider({
      readers: [reader],
      views: createHistogramViews()
    });
    const meter = meterProvider.getMeter('leetkob-test');
    registerDbObservableGauges(meter, store, 1.5);
    const appMetrics = createAppMetrics(meter);
    appMetrics.recordEndToEndDuration(42, 'AC');
    appMetrics.recordModelCall('ok', 'gemini-3.1-flash-lite', 0.5);
    appMetrics.recordVerdict('unsure', 'limit');

    const collected = await reader.collect();
    const metricMap = new Map(
      collected.resourceMetrics.scopeMetrics.flatMap((sm) =>
        sm.metrics.map((m) => [m.descriptor.name, m])
      )
    );

    expect(metricMap.get(METRIC_NAMES.queueDepth)?.dataPoints[0]?.value).toBe(1);
    expect(metricMap.get(METRIC_NAMES.labModelCostCapUsd)?.dataPoints[0]?.value).toBe(1.5);
    expect(metricMap.get(METRIC_NAMES.labModelCostUsd)?.dataPoints[0]?.value).toBe(0.0025);

    const e2eMetric = metricMap.get(METRIC_NAMES.endToEndDurationSeconds);
    expect(e2eMetric?.dataPointType).toBe(DataPointType.HISTOGRAM);
    const firstHist = e2eMetric?.dataPoints[0]?.value as { buckets?: { boundaries: number[] } };
    expect(firstHist.buckets?.boundaries).toContain(60);

    await meterProvider.shutdown();
  });

  it('records end-to-end duration with outcome "error" when a worker job fails', async () => {
    store.createSubmissionAndEnqueueJob({
      labId,
      studentId,
      sourceCode: 'int main() { return 0; }'
    });

    const reader = new TestMetricReader();
    const meterProvider = new MeterProvider({
      readers: [reader],
      views: createHistogramViews()
    });
    const appMetrics = createAppMetrics(meterProvider.getMeter('leetkob-test'));

    const failingJudge = vi.fn<SandboxJudgeFn>().mockRejectedValue(new Error('sandbox crashed'));
    const unusedChecker = vi.fn<ConstraintCheckerFn>();

    const processed = await processNextJob({
      store,
      judgeCpp: failingJudge,
      checkConstraints: unusedChecker,
      metrics: appMetrics
    });
    expect(processed).toBe(true);

    const collected = await reader.collect();
    const e2eMetric = collected.resourceMetrics.scopeMetrics
      .flatMap((sm) => sm.metrics)
      .find((m) => m.descriptor.name === METRIC_NAMES.endToEndDurationSeconds);

    expect(e2eMetric).toBeDefined();
    expect(e2eMetric?.dataPointType).toBe(DataPointType.HISTOGRAM);
    const errorPoint = e2eMetric?.dataPoints.find((dp) => dp.attributes['outcome'] === 'error');
    expect(errorPoint).toBeDefined();
    const histValue = errorPoint?.value as { count?: number };
    expect(histValue.count).toBe(1);

    await meterProvider.shutdown();
  });
});
