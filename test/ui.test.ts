import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createMapTokenVerifier } from '../src/auth.js';
import { createSeedStore } from '../src/store.js';

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      results.push(full);
    }
  }
  return results;
}

describe('React SPA Static Serving & XSS/Traversal Hardening', () => {
  let app: FastifyInstance | undefined;
  let tempStaticDir: string | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    if (tempStaticDir) {
      rmSync(tempStaticDir, { recursive: true, force: true });
      tempStaticDir = undefined;
    }
  });

  it('serves SPA routes and bundled assets with expected Content-Types and blocks path traversal', async () => {
    tempStaticDir = mkdtempSync(join(tmpdir(), 'leetkob-ui-'));
    mkdirSync(join(tempStaticDir, 'assets'), { recursive: true });
    writeFileSync(join(tempStaticDir, 'index.html'), '<!doctype html><div id="root"></div>');
    writeFileSync(join(tempStaticDir, 'assets', 'main.js'), 'console.log("ok");');
    writeFileSync(join(tempStaticDir, 'assets', 'main.css'), 'body{margin:0}');

    app = buildApp({
      store: createSeedStore(),
      verifyToken: createMapTokenVerifier(new Map()),
      staticDir: tempStaticDir
    });

    for (const spaPath of [
      '/',
      '/login',
      '/admin',
      '/ta/labs',
      '/ta/labs/11111111-1111-4111-8111-111111111111',
      '/student/labs'
    ]) {
      const res = await app.inject({ method: 'GET', url: spaPath });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toContain('text/html');
      expect(res.body).toContain('<div id="root">');
    }

    const jsRes = await app.inject({ method: 'GET', url: '/assets/main.js' });
    expect(jsRes.statusCode).toBe(200);
    expect(jsRes.headers['content-type']).toContain('application/javascript');

    const cssRes = await app.inject({ method: 'GET', url: '/assets/main.css' });
    expect(cssRes.statusCode).toBe(200);
    expect(cssRes.headers['content-type']).toContain('text/css');

    // Path traversal attempts must return 404
    const trav1 = await app.inject({ method: 'GET', url: '/assets/../../package.json' });
    expect(trav1.statusCode).toBe(404);

    const trav2 = await app.inject({ method: 'GET', url: '/assets/%2e%2e/%2e%2e/package.json' });
    expect(trav2.statusCode).toBe(404);
  });

  it('has zero dangerouslySetInnerHTML or innerHTML usage in web/src', () => {
    const webSrcDir = join(process.cwd(), 'web', 'src');
    const files = collectTsFiles(webSrcDir);
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      expect(content).not.toContain('dangerouslySetInnerHTML');
      expect(content).not.toMatch(/\.innerHTML\s*=/);
    }
  });
});
