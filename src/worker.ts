import { loadDotEnvIfPresent } from './config/env.js';
import type { ConstraintCheckerFn } from './contracts.js';
import { SqliteStore } from './db/sqlite-store.js';
import { startWorkerLoop } from './queue/worker-loop.js';
import { judgeCpp } from './sandbox/runner.js';

// TV3 integration point: replace this checker stub with the real checker pipeline after merge.
const defaultStubChecker: ConstraintCheckerFn = (request) => {
  return Promise.resolve({
    verdicts: request.constraints.map((c) => ({
      constraintId: c.id,
      verdict: 'unsure',
      evidence: [],
      decidedBy: 'limit',
      unsureReason: 'model_off',
      reason: 'Checker pipeline is not wired into worker yet.'
    })),
    callLogs: [],
    totalCostUsd: 0
  });
};

function startWorker(): void {
  loadDotEnvIfPresent();
  const rawDbPath = process.env['SQLITE_DB_PATH'];
  const dbPath = rawDbPath && rawDbPath.trim() !== '' ? rawDbPath.trim() : 'data/leetkob.db';
  const rawCostCap = process.env['LAB_COST_CAP_USD'];
  const parsedCostCap = rawCostCap && rawCostCap.trim() !== '' ? Number(rawCostCap) : NaN;
  const labCostCapUsd = Number.isFinite(parsedCostCap) && parsedCostCap >= 0 ? parsedCostCap : 1.0;
  const modelOff = process.env['MODEL_OFF']?.trim() === '1';
  const rawPoll = process.env['WORKER_POLL_MS'];
  const parsedPoll = rawPoll && rawPoll.trim() !== '' ? Number(rawPoll) : NaN;
  const pollIntervalMs = Number.isFinite(parsedPoll) && parsedPoll > 0 ? parsedPoll : 250;

  const store = new SqliteStore(dbPath);
  const handle = startWorkerLoop({
    store,
    judgeCpp,
    checkConstraints: defaultStubChecker,
    labCostCapUsd,
    modelOff,
    pollIntervalMs
  });

  const shutdown = (): void => {
    void handle.stop().finally(() => {
      store.close();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startWorker();
