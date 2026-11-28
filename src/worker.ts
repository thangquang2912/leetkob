import type { ConstraintCheckerFn, SandboxJudgeFn } from './contracts.js';
import { SqliteStore } from './db/sqlite-store.js';
import { startWorkerLoop } from './queue/worker-loop.js';

// TV1 INTEGRATION POINT:
// After TV1 (feat/sandbox-deploy) and TV3 (feat/checker-llm) merge into main,
// replace these default stubs with imports from './sandbox/runner.js' and './checker/pipeline.js'.
const defaultStubJudge: SandboxJudgeFn = (request) => {
  return Promise.resolve({
    verdict: 'AC',
    testResults: request.tests.map((t) => ({
      testIndex: t.testIndex,
      verdict: 'AC',
      timeMs: 1
    }))
  });
};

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
  const dbPath = process.env['SQLITE_DB_PATH'] ?? 'data/leetkob.db';
  const rawCostCap = process.env['LAB_COST_CAP_USD'];
  const labCostCapUsd = rawCostCap && rawCostCap.trim() !== '' ? Number(rawCostCap) : 1.0;
  const modelOff = process.env['MODEL_OFF'] === '1';
  const pollIntervalMs = Number(process.env['WORKER_POLL_MS'] ?? '250');

  const store = new SqliteStore(dbPath);
  const handle = startWorkerLoop({
    store,
    judgeCpp: defaultStubJudge,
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
