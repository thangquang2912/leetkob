import { loadDotEnvIfPresent } from './config/env.js';
import { createCheckerFromEnv } from './checker/from-env.js';
import { SqliteStore } from './db/sqlite-store.js';
import { createServiceLogger } from './observability/logger.js';
import { createAppMetrics } from './observability/metrics.js';
import { initTelemetry } from './observability/telemetry.js';
import { startWorkerLoop } from './queue/worker-loop.js';
import { judgeCpp } from './sandbox/runner.js';

async function startWorker(): Promise<void> {
  loadDotEnvIfPresent();
  const telemetry = initTelemetry({ serviceName: 'leetkob-worker' });
  const logger = createServiceLogger('leetkob-worker');
  const appMetrics = createAppMetrics(telemetry.meter);

  const rawDbPath = process.env['SQLITE_DB_PATH'];
  const dbPath = rawDbPath && rawDbPath.trim() !== '' ? rawDbPath.trim() : 'data/leetkob.db';
  const rawCostCap = process.env['LAB_COST_CAP_USD'];
  const parsedCostCap = rawCostCap && rawCostCap.trim() !== '' ? Number(rawCostCap) : NaN;
  const labCostCapUsd = Number.isFinite(parsedCostCap) && parsedCostCap >= 0 ? parsedCostCap : 1.0;
  const modelOff = process.env['MODEL_OFF']?.trim() === '1';
  const rawPoll = process.env['WORKER_POLL_MS'];
  const parsedPoll = rawPoll && rawPoll.trim() !== '' ? Number(rawPoll) : NaN;
  const pollIntervalMs = Number.isFinite(parsedPoll) && parsedPoll > 0 ? parsedPoll : 250;

  const checkConstraints = await createCheckerFromEnv(process.env, {
    logger,
    metrics: appMetrics
  });
  const store = new SqliteStore(dbPath);
  const handle = startWorkerLoop({
    store,
    judgeCpp,
    checkConstraints,
    labCostCapUsd,
    modelOff,
    pollIntervalMs,
    logger,
    metrics: appMetrics
  });
  logger.info({ pollIntervalMs, modelOff, otelEnabled: telemetry.enabled }, 'worker started');

  const shutdown = (): void => {
    void handle
      .stop()
      .then(() => telemetry.shutdown())
      .finally(() => {
        store.close();
        process.exit(0);
      });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

void startWorker();
