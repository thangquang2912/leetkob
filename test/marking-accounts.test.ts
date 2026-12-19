import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createMarkingAccounts, lockDemoAccounts } from '../src/cli/marking-accounts.js';
import { seedTestAccounts } from '../src/cli/seed-accounts.js';
import { SqliteStore } from '../src/db/sqlite-store.js';

const DEMO_PASSWORD = 'test-password-2026';

describe('accounts for marking', () => {
  let tempDir: string;
  let store: SqliteStore;
  let app: FastifyInstance;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'leetkob-marking-'));
    store = new SqliteStore(join(tempDir, 'leetkob.db'));
    app = buildApp({ store, verifyToken: (token) => store.getPrincipalByToken(token) });
  });

  afterEach(async () => {
    await app.close();
    store.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  async function login(username: string, password: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { username, password }
    });
    return { status: res.statusCode, token: res.json<{ token?: string }>().token ?? '' };
  }

  async function classNames(token: string): Promise<readonly string[]> {
    const res = await app.inject({
      method: 'GET',
      url: '/classes',
      headers: { authorization: `Bearer ${token}` }
    });
    return res.json<{ classes: Array<{ name: string }> }>().classes.map((c) => c.name);
  }

  it('gives every role its own working password, with the TA and both students in one class', async () => {
    const accounts = createMarkingAccounts(store);
    expect(accounts.map((a) => a.role)).toEqual(['admin', 'ta', 'student', 'student']);
    expect(new Set(accounts.map((a) => a.password)).size).toBe(4);
    for (const { username, password } of accounts) {
      const { status, token } = await login(username, password);
      expect(status).toBe(200);
      expect(await classNames(token)).toEqual(['PA5 Marking']);
    }
  });

  it('sets new passwords when run again, and ends the old sessions', async () => {
    const [, first] = createMarkingAccounts(store);
    const old = await login('marker-ta', first?.password ?? '');
    const [, second] = createMarkingAccounts(store);

    expect((await login('marker-ta', first?.password ?? '')).status).toBe(401);
    expect(store.getPrincipalByToken(old.token)).toBeUndefined();
    const { status, token } = await login('marker-ta', second?.password ?? '');
    expect(status).toBe(200);
    expect(await classNames(token)).toEqual(['PA5 Marking']);
  });

  it('locks the demo accounts out, open sessions included, and leaves the marking ones', async () => {
    seedTestAccounts(store, DEMO_PASSWORD);
    const [, ta] = createMarkingAccounts(store);
    const open = await login('ta1', DEMO_PASSWORD);
    expect(open.status).toBe(200);

    const locked = lockDemoAccounts(store);
    expect(locked).toEqual(['admin', 'ta1', 'ta2', 'student1', 'student2']);
    for (const username of locked) {
      expect((await login(username, DEMO_PASSWORD)).status).toBe(401);
    }
    expect(store.getPrincipalByToken(open.token)).toBeUndefined();
    expect((await login('marker-ta', ta?.password ?? '')).status).toBe(200);
  });
});
