import type { EvidenceLine, LabConstraintSpec, SandboxTestCase } from '../contracts.js';

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POSITIVE_INT_REGEX = /^[1-9][0-9]*$/;
const DEFAULT_PAGE = 1;
const MAX_PAGE = 1_000_000;
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

export interface ParsedPagination {
  readonly ok: true;
  readonly page: number;
  readonly pageSize: number;
}

export interface PaginationError {
  readonly ok: false;
  readonly detail: string;
}

export interface CreateLabPayload {
  readonly classId: string;
  readonly title: string;
  readonly statement: string;
  readonly deadline: string | null;
  readonly cpuTimeLimitMs: number;
  readonly memoryLimitMb: number;
  readonly tests: readonly SandboxTestCase[];
  readonly constraints: readonly LabConstraintSpec[];
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

export function readNonEmptyString(
  obj: Record<string, unknown>,
  field: string
): string | undefined {
  const val = obj[field];
  if (typeof val !== 'string' || val.trim().length === 0) {
    return undefined;
  }
  return val;
}

export function readOptionalNullableIsoDate(
  obj: Record<string, unknown>,
  field: string
): { readonly ok: true; readonly value: string | null } | { readonly ok: false } {
  const val = obj[field];
  if (val === undefined || val === null) {
    return { ok: true, value: null };
  }
  if (typeof val !== 'string' || val.trim().length === 0 || Number.isNaN(Date.parse(val))) {
    return { ok: false };
  }
  return { ok: true, value: new Date(val).toISOString() };
}

export function readIntInRange(
  obj: Record<string, unknown>,
  field: string,
  defaultValue: number,
  min: number,
  max: number
): number | undefined {
  const val = obj[field];
  if (val === undefined) {
    return defaultValue;
  }
  if (typeof val !== 'number' || !Number.isInteger(val) || val < min || val > max) {
    return undefined;
  }
  return val;
}

export function parseEvidenceLines(raw: unknown): readonly EvidenceLine[] | undefined {
  if (raw === undefined) {
    return [];
  }
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const out: EvidenceLine[] = [];
  for (const entry of raw) {
    const item = asRecord(entry);
    if (!item) {
      return undefined;
    }
    const line = item['line'];
    const text = item['text'];
    if (
      typeof line !== 'number' ||
      !Number.isInteger(line) ||
      line < 1 ||
      typeof text !== 'string'
    ) {
      return undefined;
    }
    out.push({ line, text });
  }
  return out;
}

export function parsePaginationFromRawUrl(rawUrl: string): ParsedPagination | PaginationError {
  const queryIndex = rawUrl.indexOf('?');
  if (queryIndex === -1) {
    return { ok: true, page: DEFAULT_PAGE, pageSize: DEFAULT_PAGE_SIZE };
  }

  const rawQuery = rawUrl.slice(queryIndex + 1);
  if (rawQuery.length === 0) {
    return { ok: true, page: DEFAULT_PAGE, pageSize: DEFAULT_PAGE_SIZE };
  }

  const searchParams = new URLSearchParams(rawQuery);
  const seenKeys = new Set<string>();

  for (const key of searchParams.keys()) {
    if (key !== 'page' && key !== 'pageSize') {
      return {
        ok: false,
        detail: `Unknown query parameter '${key}' is not allowed.`
      };
    }
    const allValues = searchParams.getAll(key);
    if (allValues.length > 1) {
      return {
        ok: false,
        detail: `Query parameter '${key}' must not be specified more than once.`
      };
    }
    seenKeys.add(key);
  }

  let page = DEFAULT_PAGE;
  if (seenKeys.has('page')) {
    const rawPage = searchParams.get('page') ?? '';
    if (!POSITIVE_INT_REGEX.test(rawPage)) {
      return {
        ok: false,
        detail: "Query parameter 'page' must be an integer from 1 to 1000000."
      };
    }
    const parsedPage = Number(rawPage);
    if (!Number.isSafeInteger(parsedPage) || parsedPage < 1 || parsedPage > MAX_PAGE) {
      return {
        ok: false,
        detail: "Query parameter 'page' must be an integer from 1 to 1000000."
      };
    }
    page = parsedPage;
  }

  let pageSize = DEFAULT_PAGE_SIZE;
  if (seenKeys.has('pageSize')) {
    const rawPageSize = searchParams.get('pageSize') ?? '';
    if (!POSITIVE_INT_REGEX.test(rawPageSize)) {
      return {
        ok: false,
        detail: "Query parameter 'pageSize' must be an integer from 1 to 100."
      };
    }
    const parsedPageSize = Number(rawPageSize);
    if (
      !Number.isSafeInteger(parsedPageSize) ||
      parsedPageSize < 1 ||
      parsedPageSize > MAX_PAGE_SIZE
    ) {
      return {
        ok: false,
        detail: "Query parameter 'pageSize' must be an integer from 1 to 100."
      };
    }
    pageSize = parsedPageSize;
  }

  return { ok: true, page, pageSize };
}

export function parseCreateLabPayload(
  rawBody: unknown
):
  | { readonly ok: true; readonly data: CreateLabPayload }
  | { readonly ok: false; readonly detail: string } {
  const body = asRecord(rawBody);
  if (!body) {
    return { ok: false, detail: 'Request body must be a JSON object.' };
  }

  const classId = readNonEmptyString(body, 'classId');
  const title = readNonEmptyString(body, 'title');
  const statement = readNonEmptyString(body, 'statement');
  if (!classId || !title || !statement) {
    return { ok: false, detail: "Fields 'classId', 'title', and 'statement' are required." };
  }

  const deadlineParsed = readOptionalNullableIsoDate(body, 'deadline');
  if (!deadlineParsed.ok) {
    return { ok: false, detail: "Field 'deadline' must be a valid ISO-8601 date string or null." };
  }

  const cpuTimeLimitMs = readIntInRange(body, 'cpuTimeLimitMs', 1000, 1000, 5000);
  if (cpuTimeLimitMs === undefined) {
    return {
      ok: false,
      detail: "Field 'cpuTimeLimitMs' must be an integer between 1000 and 5000."
    };
  }

  const memoryLimitMb = readIntInRange(body, 'memoryLimitMb', 256, 64, 512);
  if (memoryLimitMb === undefined) {
    return { ok: false, detail: "Field 'memoryLimitMb' must be an integer between 64 and 512." };
  }

  const rawTests = body['tests'];
  if (!Array.isArray(rawTests) || rawTests.length === 0) {
    return { ok: false, detail: "Field 'tests' must be a non-empty array." };
  }

  const tests: SandboxTestCase[] = [];
  for (let i = 0; i < rawTests.length; i++) {
    const item = asRecord(rawTests[i]);
    if (!item || typeof item['input'] !== 'string' || typeof item['expectedOutput'] !== 'string') {
      return {
        ok: false,
        detail: `Test case at index ${String(i)} must include string 'input' and 'expectedOutput'.`
      };
    }
    const rawIdx = item['testIndex'];
    const testIndex =
      rawIdx === undefined
        ? i + 1
        : typeof rawIdx === 'number' && Number.isInteger(rawIdx) && rawIdx >= 1
          ? rawIdx
          : undefined;
    if (testIndex === undefined) {
      return { ok: false, detail: `Test case at index ${String(i)} has invalid 'testIndex'.` };
    }
    tests.push({ testIndex, input: item['input'], expectedOutput: item['expectedOutput'] });
  }

  const rawConstraints = body['constraints'];
  if (!Array.isArray(rawConstraints) || rawConstraints.length === 0) {
    return { ok: false, detail: "Field 'constraints' must be a non-empty array." };
  }

  const seenIds = new Set<string>();
  const constraints: LabConstraintSpec[] = [];
  for (let i = 0; i < rawConstraints.length; i++) {
    const item = asRecord(rawConstraints[i]);
    if (!item) {
      return { ok: false, detail: `Constraint at index ${String(i)} must be an object.` };
    }
    const id = readNonEmptyString(item, 'id');
    const text = readNonEmptyString(item, 'text');
    const deduction = item['deduction'];
    if (
      !id ||
      !text ||
      typeof deduction !== 'number' ||
      !Number.isFinite(deduction) ||
      deduction < 0 ||
      deduction > 10
    ) {
      return {
        ok: false,
        detail: `Constraint at index ${String(i)} must include 'id', 'text', and 'deduction' (0..10).`
      };
    }
    if (seenIds.has(id)) {
      return { ok: false, detail: `Duplicate constraint id '${id}'.` };
    }
    seenIds.add(id);
    constraints.push({ id: id.trim(), text: text.trim(), deduction });
  }

  return {
    ok: true,
    data: {
      classId: classId.trim(),
      title: title.trim(),
      statement,
      deadline: deadlineParsed.value,
      cpuTimeLimitMs,
      memoryLimitMb,
      tests,
      constraints
    }
  };
}
