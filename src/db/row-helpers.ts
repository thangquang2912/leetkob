import type { SQLOutputValue } from 'node:sqlite';
import type { EvidenceLine } from '../contracts.js';
import type { JudgeJobRecord, JudgeJobStatus } from './types.js';

export type DbRow = Record<string, SQLOutputValue>;

export function reqStr(val: SQLOutputValue | undefined, field: string): string {
  if (typeof val !== 'string') {
    throw new Error(`Expected string for column '${field}'`);
  }
  return val;
}

export function optStr(val: SQLOutputValue | undefined): string | null {
  if (val === undefined || val === null) {
    return null;
  }
  if (typeof val !== 'string') {
    throw new Error('Expected string or null column value');
  }
  return val;
}

export function reqNum(val: SQLOutputValue | undefined, field: string): number {
  if (typeof val !== 'number') {
    throw new Error(`Expected number for column '${field}'`);
  }
  return val;
}

export function optNum(val: SQLOutputValue | undefined): number | null {
  if (val === undefined || val === null) {
    return null;
  }
  if (typeof val !== 'number') {
    throw new Error('Expected number or null column value');
  }
  return val;
}

export function parseEvidenceJson(raw: string): EvidenceLine[] {
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error('Invalid evidence JSON array');
  }
  const out: EvidenceLine[] = [];
  for (const item of parsed) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new Error('Invalid evidence item');
    }
    const obj = item as Record<string, unknown>;
    if (typeof obj['line'] !== 'number' || typeof obj['text'] !== 'string') {
      throw new Error('Invalid evidence entry shape');
    }
    out.push({ line: obj['line'], text: obj['text'] });
  }
  return out;
}

export function parseStringArrayJson(raw: string): string[] {
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed) || !parsed.every((v) => typeof v === 'string')) {
    throw new Error('Invalid string array JSON');
  }
  return parsed;
}

export function mapJudgeJobRow(row: DbRow): JudgeJobRecord {
  return {
    jobId: reqStr(row['job_id'], 'job_id'),
    submissionId: reqStr(row['submission_id'], 'submission_id'),
    status: reqStr(row['status'], 'status') as JudgeJobStatus,
    workerId: optStr(row['worker_id']),
    attempts: reqNum(row['attempts'], 'attempts'),
    errorMessage: optStr(row['error_message']),
    createdAt: reqStr(row['created_at'], 'created_at'),
    startedAt: optStr(row['started_at']),
    finishedAt: optStr(row['finished_at'])
  };
}
