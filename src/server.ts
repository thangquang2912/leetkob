import { buildApp } from './app.js';
import { loadDotEnvIfPresent, loadServerConfig } from './config/env.js';
import { SqliteStore } from './db/sqlite-store.js';
import { createServiceLogger } from './observability/logger.js';
import { createAppMetrics, registerDbObservableGauges } from './observability/metrics.js';
import { initTelemetry } from './observability/telemetry.js';
import type { TokenVerifier } from './types.js';
import { createMapTokenVerifier } from './utils/auth.js';

async function start(): Promise<void> {
  loadDotEnvIfPresent();
  const telemetry = initTelemetry({ serviceName: 'leetkob-api' });
  const logger = createServiceLogger('leetkob-api');
  const config = loadServerConfig();
  const store = new SqliteStore(config.sqliteDbPath);
  const demoVerifier = createMapTokenVerifier(config.demoTokens);
  const verifyToken: TokenVerifier = (token) => {
    return store.getPrincipalByToken(token) ?? demoVerifier(token);
  };

  registerDbObservableGauges(telemetry.meter, store, config.labCostCapUsd);
  const appMetrics = createAppMetrics(telemetry.meter);

  const app = buildApp({
    store,
    verifyToken,
    appealReopenEnabled: config.appealReopenEnabled,
    logger,
    metrics: appMetrics
  });

  const shutdown = (): void => {
    void app
      .close()
      .then(() => telemetry.shutdown())
      .finally(() => {
        store.close();
        process.exit(0);
      });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ host: config.host, port: config.port });
  logger.info(
    { host: config.host, port: config.port, otelEnabled: telemetry.enabled },
    'api started'
  );
}

void start();
