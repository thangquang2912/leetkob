import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';

const DEFAULT_STATIC_DIR = fileURLToPath(new URL('../../dist/public', import.meta.url));

const MIME_TYPES: Record<string, string> = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8'
};

function getContentType(filePath: string): string {
  const dotIdx = filePath.lastIndexOf('.');
  const ext = dotIdx === -1 ? '' : filePath.slice(dotIdx).toLowerCase();
  return MIME_TYPES[ext] ?? 'application/octet-stream';
}

export function resolveSafeAssetPath(rootDir: string, rawSubpath: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawSubpath);
  } catch {
    return undefined;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) {
    return undefined;
  }
  const normalizedRoot = resolve(rootDir);
  const candidate = resolve(normalizedRoot, decoded.replace(/^\/+/, ''));
  if (!candidate.startsWith(normalizedRoot + sep)) {
    return undefined;
  }
  return candidate;
}

const SPA_ROUTES = ['/', '/login', '/admin', '/ta', '/ta/*', '/student', '/student/*'] as const;

export function registerStaticRoutes(app: FastifyInstance, staticDir?: string): void {
  const rootDir = resolve(staticDir ?? DEFAULT_STATIC_DIR);
  const indexPath = join(rootDir, 'index.html');
  const assetsDir = join(rootDir, 'assets');

  for (const route of SPA_ROUTES) {
    app.get(route, (_request, reply) => {
      if (!existsSync(indexPath)) {
        return reply.code(404).send({
          error: 'Frontend bundle not found. Run "npm run build" first.'
        });
      }
      const html = readFileSync(indexPath, 'utf8');
      return reply
        .code(200)
        .header('Cache-Control', 'no-cache')
        .header('Content-Type', 'text/html; charset=utf-8')
        .send(html);
    });
  }

  app.get('/assets/*', (request, reply) => {
    const rawWildcard = (request.params as { '*': string })['*'];
    const targetPath = resolveSafeAssetPath(assetsDir, rawWildcard);
    if (!targetPath || !existsSync(targetPath)) {
      return reply.code(404).send({ error: 'Asset not found.' });
    }
    const stat = statSync(targetPath);
    if (!stat.isFile()) {
      return reply.code(404).send({ error: 'Asset not found.' });
    }
    const body = readFileSync(targetPath);
    return reply
      .code(200)
      .header('Cache-Control', 'public, max-age=31536000, immutable')
      .header('Content-Type', getContentType(targetPath))
      .send(body);
  });
}
