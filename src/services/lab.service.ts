import type { LabConstraintSpec } from '../contracts.js';
import type {
  LabDetailRecord,
  LabStatsRecord,
  LabSummaryRecord,
  SqliteStore
} from '../db/sqlite-store.js';
import type { Principal } from '../types.js';
import { STUDENT_REVIEW_NOTICE } from '../utils/student-mapper.js';
import { parseCreateLabPayload, UUID_REGEX } from '../utils/validation.js';
import type { ServiceResult } from './types.js';

export interface StudentLabDto {
  readonly labId: string;
  readonly classId: string;
  readonly className: string;
  readonly title: string;
  readonly statement: string;
  readonly deadline: string | null;
  readonly cpuTimeLimitMs: number;
  readonly memoryLimitMb: number;
  readonly publishedAt: string | null;
  readonly constraints: readonly LabConstraintSpec[];
  readonly reviewNotice: string;
}

export function listLabsForPrincipal(
  store: SqliteStore,
  principal: Principal
): readonly LabSummaryRecord[] {
  return principal.role === 'admin'
    ? store.listLabSummaries(null, true)
    : store.listLabSummaries(principal.classIds, principal.role === 'ta');
}

export function createLabForTa(
  store: SqliteStore,
  principal: Principal,
  rawBody: unknown
): ServiceResult<LabDetailRecord> {
  const parsed = parseCreateLabPayload(rawBody);
  if (!parsed.ok) {
    return { ok: false, slug: 'invalid-request', detail: parsed.detail };
  }

  const cls = store.getClassById(parsed.data.classId);
  if (!cls || !principal.classIds.includes(cls.classId)) {
    return {
      ok: false,
      slug: 'class-not-found',
      detail: `Class '${parsed.data.classId}' was not found.`
    };
  }

  const lab = store.createLab({
    classId: cls.classId,
    title: parsed.data.title,
    statement: parsed.data.statement,
    deadline: parsed.data.deadline,
    cpuTimeLimitMs: parsed.data.cpuTimeLimitMs,
    memoryLimitMb: parsed.data.memoryLimitMb,
    createdBy: principal.userId,
    tests: parsed.data.tests,
    constraints: parsed.data.constraints
  });

  return { ok: true, data: lab };
}

export function getLabForPrincipal(
  store: SqliteStore,
  principal: Principal,
  rawLabId: string
): ServiceResult<LabDetailRecord | StudentLabDto> {
  if (!UUID_REGEX.test(rawLabId)) {
    return {
      ok: false,
      slug: 'invalid-lab-id',
      detail: "Path parameter 'labId' must be a valid UUID."
    };
  }
  const normalizedLabId = rawLabId.toLowerCase();
  const lab = store.getLabDetail(normalizedLabId);
  if (!lab || (principal.role !== 'admin' && !principal.classIds.includes(lab.classId))) {
    return {
      ok: false,
      slug: 'lab-not-found',
      detail: `No accessible lab found for ID '${normalizedLabId}'.`
    };
  }

  if (principal.role === 'student') {
    // FAQ-02 & FAQ-06: hide hidden test inputs/outputs; expose constraints, deductions, and review notice.
    return {
      ok: true,
      data: {
        labId: lab.labId,
        classId: lab.classId,
        className: lab.className,
        title: lab.title,
        statement: lab.statement,
        deadline: lab.deadline,
        cpuTimeLimitMs: lab.cpuTimeLimitMs,
        memoryLimitMb: lab.memoryLimitMb,
        publishedAt: lab.publishedAt,
        constraints: lab.constraints,
        reviewNotice: STUDENT_REVIEW_NOTICE
      }
    };
  }

  return { ok: true, data: lab };
}

export interface LabStatsDto extends LabStatsRecord {
  readonly labId: string;
  readonly generatedAt: string;
}

/** Counts for a load test, for a TA of the lab's class (docs/contract/lab-stats.md). */
export function getLabStatsForTa(
  store: SqliteStore,
  principal: Principal,
  rawLabId: string
): ServiceResult<LabStatsDto> {
  if (!UUID_REGEX.test(rawLabId)) {
    return {
      ok: false,
      slug: 'invalid-lab-id',
      detail: "Path parameter 'labId' must be a valid UUID."
    };
  }
  const labId = rawLabId.toLowerCase();
  const lab = store.getLabDetail(labId);
  if (!lab || !principal.classIds.includes(lab.classId)) {
    return {
      ok: false,
      slug: 'lab-not-found',
      detail: `No accessible lab found for ID '${labId}'.`
    };
  }
  return {
    ok: true,
    data: { labId, generatedAt: new Date().toISOString(), ...store.getLabStats(labId) }
  };
}
