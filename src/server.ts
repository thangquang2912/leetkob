import { buildApp } from './app.js';
import { loadDotEnvIfPresent, loadServerConfig } from './config/env.js';
import { SqliteStore } from './db/sqlite-store.js';
import type { TokenVerifier } from './types.js';
import { createMapTokenVerifier } from './utils/auth.js';

async function start(): Promise<void> {
  loadDotEnvIfPresent();
  const config = loadServerConfig();
  const store = new SqliteStore(config.sqliteDbPath);
  const demoVerifier = createMapTokenVerifier(config.demoTokens);
  const verifyToken: TokenVerifier = (token) => {
    return store.getPrincipalByToken(token) ?? demoVerifier(token);
  };

  const app = buildApp({
    store,
    verifyToken,
    appealReopenEnabled: config.appealReopenEnabled
  });

  const shutdown = (): void => {
    void app.close().finally(() => {
      store.close();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ host: config.host, port: config.port });
}

void start();
