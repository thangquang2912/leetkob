import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createMapTokenVerifier } from '../src/auth.js';
import { createSeedStore } from '../src/store.js';

const COMMIT = '0123456789abcdef0123456789abcdef01234567';

describe('GET /version', () => {
  let dir: string;
  let app: FastifyInstance | undefined;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'leetkob-version-'));
  });

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    rmSync(dir, { recursive: true, force: true });
  });

  function appWith(versionFile: string): FastifyInstance {
    app = buildApp({
      store: createSeedStore(),
      verifyToken: createMapTokenVerifier(new Map()),
      versionFile
    });
    return app;
  }

  it('reports the deployed commit and tag without authentication and is never cached', async () => {
    const file = join(dir, 'version.json');
    writeFileSync(
      file,
      JSON.stringify({ commit: COMMIT, tag: 'pa5', ref: 'pa5', builtAt: '2026-12-22T10:00:00Z' })
    );

    const res = await appWith(file).inject({ method: 'GET', url: '/version' });

    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.json()).toEqual({
      commit: COMMIT,
      shortCommit: '0123456',
      tag: 'pa5',
      ref: 'pa5',
      builtAt: '2026-12-22T10:00:00Z'
    });
  });

  it('reads the file on each request, so a redeploy is visible without a restart', async () => {
    const file = join(dir, 'version.json');
    writeFileSync(file, JSON.stringify({ commit: COMMIT, tag: null }));
    const server = appWith(file);
    const first = await server.inject({ method: 'GET', url: '/version' });
    expect(first.json<{ tag: string | null }>().tag).toBeNull();

    const next = 'fedcba9876543210fedcba9876543210fedcba98';
    writeFileSync(file, JSON.stringify({ commit: next, tag: 'pa5' }));
    const second = await server.inject({ method: 'GET', url: '/version' });
    expect(second.json()).toMatchObject({ commit: next, shortCommit: 'fedcba9', tag: 'pa5' });
  });

  it.each([
    ['a missing file', undefined],
    ['invalid JSON', '{not json'],
    ['a value that is not an object', '"abc"'],
    ['a commit that is not a full SHA', JSON.stringify({ commit: 'abc1234', tag: 'pa5' })]
  ])('reports unknown instead of failing for %s', async (_label, content) => {
    const file = join(dir, 'version.json');
    if (content !== undefined) {
      writeFileSync(file, content);
    }

    const res = await appWith(file).inject({ method: 'GET', url: '/version' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      commit: 'unknown',
      shortCommit: 'unknown',
      tag: null,
      ref: null,
      builtAt: null
    });
  });
});
