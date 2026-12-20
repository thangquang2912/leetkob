import { existsSync } from 'node:fs';
import { SEED_IDS } from '../store.js';
import type { Principal } from '../types.js';

export interface ServerConfig {
  readonly host: string;
  readonly port: number;
  readonly sqliteDbPath: string;
  readonly demoTokens: ReadonlyMap<string, Principal>;
  readonly appealReopenEnabled: boolean;
  readonly labCostCapUsd: number;
}

export interface SeedConfig {
  readonly sqliteDbPath: string;
  readonly seedPassword: string;
}

function nonEmpty(value: string | undefined, fallback: string): string {
  return value !== undefined && value.trim() !== '' ? value.trim() : fallback;
}

export function loadDotEnvIfPresent(envPath = '.env'): void {
  if (existsSync(envPath)) {
    process.loadEnvFile(envPath);
  }
}

function buildDemoTokenMap(env: NodeJS.ProcessEnv): ReadonlyMap<string, Principal> {
  const entries: Array<[string, Principal]> = [];

  const ta1Token = env['DEMO_TA_CLASS1_TOKEN']?.trim();
  if (ta1Token) {
    entries.push([ta1Token, { userId: 'ta-class-a', role: 'ta', classIds: [SEED_IDS.CLASS_A] }]);
  }

  const ta2Token = env['DEMO_TA_CLASS2_TOKEN']?.trim();
  if (ta2Token) {
    entries.push([ta2Token, { userId: 'ta-class-b', role: 'ta', classIds: [SEED_IDS.CLASS_B] }]);
  }

  const studentToken = env['DEMO_STUDENT_TOKEN']?.trim();
  if (studentToken) {
    entries.push([
      studentToken,
      { userId: 'student-1', role: 'student', classIds: [SEED_IDS.CLASS_A] }
    ]);
  }

  const adminToken = env['DEMO_ADMIN_TOKEN']?.trim();
  if (adminToken) {
    entries.push([adminToken, { userId: 'admin-1', role: 'admin', classIds: [] }]);
  }

  return new Map(entries);
}

export function loadServerConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const host = nonEmpty(env['HOST'], '127.0.0.1');
  const rawPort = Number(nonEmpty(env['PORT'], '3000'));
  const port = Number.isInteger(rawPort) && rawPort > 0 && rawPort <= 65535 ? rawPort : 3000;
  const sqliteDbPath = nonEmpty(env['SQLITE_DB_PATH'], 'data/leetkob.db');

  const rawCostCap = env['LAB_COST_CAP_USD'];
  const parsedCostCap = rawCostCap && rawCostCap.trim() !== '' ? Number(rawCostCap) : NaN;
  const labCostCapUsd = Number.isFinite(parsedCostCap) && parsedCostCap >= 0 ? parsedCostCap : 1.0;

  return {
    host,
    port,
    sqliteDbPath,
    demoTokens: buildDemoTokenMap(env),
    appealReopenEnabled: nonEmpty(env['APPEAL_REOPEN_ENABLED'], '1') !== '0',
    labCostCapUsd
  };
}

export function loadSeedConfig(env: NodeJS.ProcessEnv = process.env): SeedConfig {
  return {
    sqliteDbPath: nonEmpty(env['SQLITE_DB_PATH'], 'data/leetkob.db'),
    seedPassword: nonEmpty(env['SEED_PASSWORD'], 'leetkob-demo-2026')
  };
}
