import type { Meter } from '@opentelemetry/api';
import { AggregationType, type ViewOptions } from '@opentelemetry/sdk-metrics';
import type { ConstraintDecider, ConstraintVerdictKind } from '../contracts.js';

export const END_TO_END_DURATION_BUCKETS_SECONDS: readonly number[] = [
  1, 2, 5, 10, 15, 30, 45, 60, 90, 120, 180, 300, 600, 900
];

export const SANDBOX_DURATION_BUCKETS_SECONDS: readonly number[] = [
  0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60
];

export const MODEL_CALL_DURATION_BUCKETS_SECONDS: readonly number[] = [
  0.25, 0.5, 1, 2, 5, 10, 15, 30, 45, 60, 90
];

export type ModelCallOutcome =
  'ok' | 'timeout' | 'error' | 'cost_cap' | 'model_off' | 'schema_invalid';

export const METRIC_NAMES = {
  httpRequests: 'http.server.requests',
  queueDepth: 'queue.depth',
  queueOldestAgeSeconds: 'queue.oldest_job_age',
  sandboxDurationSeconds: 'sandbox.judge.duration',
  endToEndDurationSeconds: 'submission.end_to_end.duration',
  modelCalls: 'model.calls',
  modelCallDurationSeconds: 'model.call.duration',
  verdictsTotal: 'verdict.total',
  labModelCostUsd: 'lab.model.cost',
  labModelCostCapUsd: 'lab.model.cost_cap'
} as const;

export function createHistogramViews(): ViewOptions[] {
  return [
    {
      instrumentName: METRIC_NAMES.endToEndDurationSeconds,
      aggregation: {
        type: AggregationType.EXPLICIT_BUCKET_HISTOGRAM,
        options: { boundaries: [...END_TO_END_DURATION_BUCKETS_SECONDS] }
      }
    },
    {
      instrumentName: METRIC_NAMES.sandboxDurationSeconds,
      aggregation: {
        type: AggregationType.EXPLICIT_BUCKET_HISTOGRAM,
        options: { boundaries: [...SANDBOX_DURATION_BUCKETS_SECONDS] }
      }
    },
    {
      instrumentName: METRIC_NAMES.modelCallDurationSeconds,
      aggregation: {
        type: AggregationType.EXPLICIT_BUCKET_HISTOGRAM,
        options: { boundaries: [...MODEL_CALL_DURATION_BUCKETS_SECONDS] }
      }
    }
  ];
}

export interface AppMetrics {
  recordHttpRequest(method: string, route: string, statusCode: number): void;
  recordSandboxDuration(durationSeconds: number, verdict: string): void;
  recordEndToEndDuration(durationSeconds: number, outcome: string): void;
  recordModelCall(outcome: ModelCallOutcome, model: string, durationSeconds?: number): void;
  recordVerdict(verdict: ConstraintVerdictKind, decidedBy: ConstraintDecider): void;
}

export function createAppMetrics(meter: Meter): AppMetrics {
  const httpRequests = meter.createCounter(METRIC_NAMES.httpRequests, {
    description: 'Total HTTP requests handled by LeeTKOB API'
  });
  const sandboxDuration = meter.createHistogram(METRIC_NAMES.sandboxDurationSeconds, {
    description: 'Time spent compiling and running a submission inside the C++ sandbox',
    unit: 's',
    advice: { explicitBucketBoundaries: [...SANDBOX_DURATION_BUCKETS_SECONDS] }
  });
  const endToEndDuration = meter.createHistogram(METRIC_NAMES.endToEndDurationSeconds, {
    description: 'Time from submission acceptance to final judge result',
    unit: 's',
    advice: { explicitBucketBoundaries: [...END_TO_END_DURATION_BUCKETS_SECONDS] }
  });
  const modelCalls = meter.createCounter(METRIC_NAMES.modelCalls, {
    description: 'Constraint checker model calls by outcome'
  });
  const modelCallDuration = meter.createHistogram(METRIC_NAMES.modelCallDurationSeconds, {
    description: 'Latency of constraint checker model calls',
    unit: 's',
    advice: { explicitBucketBoundaries: [...MODEL_CALL_DURATION_BUCKETS_SECONDS] }
  });
  const verdictsTotal = meter.createCounter(METRIC_NAMES.verdictsTotal, {
    description: 'Constraint verdicts recorded by verdict type and decider'
  });

  return {
    recordHttpRequest(method, route, statusCode) {
      httpRequests.add(1, {
        'http.request.method': method,
        'http.route': route,
        'http.response.status_code': statusCode
      });
    },
    recordSandboxDuration(durationSeconds, verdict) {
      sandboxDuration.record(Math.max(0, durationSeconds), { verdict });
    },
    recordEndToEndDuration(durationSeconds, outcome) {
      endToEndDuration.record(Math.max(0, durationSeconds), { outcome });
    },
    recordModelCall(outcome, model, durationSeconds) {
      modelCalls.add(1, { outcome, model });
      if (durationSeconds !== undefined) {
        modelCallDuration.record(Math.max(0, durationSeconds), { outcome, model });
      }
    },
    recordVerdict(verdict, decidedBy) {
      verdictsTotal.add(1, { verdict, decided_by: decidedBy });
    }
  };
}

export interface DbMetricsReader {
  getQueueMetrics(): { readonly depth: number; readonly oldestAgeSeconds: number };
  getLabModelCosts(): readonly { readonly labId: string; readonly totalCostUsd: number }[];
}

/**
 * Registers observable gauges read directly from SQLite by the API process so queue depth,
 * oldest job age, and lab model spend remain visible even if the worker process dies.
 */
export function registerDbObservableGauges(
  meter: Meter,
  reader: DbMetricsReader,
  labCostCapUsd: number
): void {
  const queueDepth = meter.createObservableGauge(METRIC_NAMES.queueDepth, {
    description: 'Number of queued judge jobs waiting for a worker'
  });
  const queueOldestAge = meter.createObservableGauge(METRIC_NAMES.queueOldestAgeSeconds, {
    description: 'Age in seconds of the oldest queued judge job',
    unit: 's'
  });
  const labModelCost = meter.createObservableGauge(METRIC_NAMES.labModelCostUsd, {
    description: 'Estimated cumulative LLM spend per lab in USD',
    unit: 'usd'
  });
  const labModelCostCap = meter.createObservableGauge(METRIC_NAMES.labModelCostCapUsd, {
    description: 'Configured per-lab LLM cost cap in USD',
    unit: 'usd'
  });

  meter.addBatchObservableCallback(
    (result) => {
      const queue = reader.getQueueMetrics();
      result.observe(queueDepth, queue.depth);
      result.observe(queueOldestAge, queue.oldestAgeSeconds);
      result.observe(labModelCostCap, labCostCapUsd);
      for (const entry of reader.getLabModelCosts()) {
        result.observe(labModelCost, entry.totalCostUsd, { 'lab.id': entry.labId });
      }
    },
    [queueDepth, queueOldestAge, labModelCost, labModelCostCap]
  );
}
