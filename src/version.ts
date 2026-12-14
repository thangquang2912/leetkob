// The release that is running, for GET /version and the page footer.
// deploy/deploy.sh writes version.json at the repository root (next to package.json) on the VM.
// It is read on every request, so a deploy never has to restart the API in a particular order,
// and a missing or broken file reports "unknown" instead of failing the request.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface VersionInfo {
  readonly commit: string;
  readonly shortCommit: string;
  readonly tag: string | null;
  readonly ref: string | null;
  readonly builtAt: string | null;
}

// src/version.ts and dist/version.js both sit one level below the repository root.
export const DEFAULT_VERSION_FILE = fileURLToPath(new URL('../version.json', import.meta.url));

const UNKNOWN: VersionInfo = {
  commit: 'unknown',
  shortCommit: 'unknown',
  tag: null,
  ref: null,
  builtAt: null
};

const COMMIT_REGEX = /^[0-9a-f]{40}$/;

function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

export function readVersionInfo(filePath: string = DEFAULT_VERSION_FILE): VersionInfo {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return UNKNOWN;
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return UNKNOWN;
  }
  const record = parsed as Record<string, unknown>;
  const commit = optionalString(record['commit'])?.toLowerCase();
  if (commit === undefined || !COMMIT_REGEX.test(commit)) {
    return UNKNOWN;
  }
  return {
    commit,
    shortCommit: commit.slice(0, 7),
    tag: optionalString(record['tag']),
    ref: optionalString(record['ref']),
    builtAt: optionalString(record['builtAt'])
  };
}
