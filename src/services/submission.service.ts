import type {
  EnqueueOnceOutput,
  LabDetailRecord,
  SqliteStore,
  StoredConstraintVerdict,
  SubmissionRecord
} from '../db/sqlite-store.js';
import type { Principal } from '../types.js';
import { type StudentSubmissionDto, toStudentSubmissionDto } from '../utils/student-mapper.js';
import { asRecord, readNonEmptyString, UUID_REGEX } from '../utils/validation.js';
import type { ServiceResult } from './types.js';

export const MAX_SUBMISSION_BYTES = 65_536; // FAQ-05: 64 KB source limit

/** Visible ASCII, no spaces, 1 to 128 characters: a UUID or `<run>-<student>` fits. */
const REQUEST_KEY_REGEX = /^[\x21-\x7e]{1,128}$/;

/**
 * Reads the Idempotency-Key header. Absent means no key; anything else must be one valid value.
 */
export function parseRequestKey(
  raw: string | readonly string[] | undefined
): { readonly ok: true; readonly key: string | undefined } | { readonly ok: false } {
  if (raw === undefined) {
    return { ok: true, key: undefined };
  }
  if (typeof raw !== 'string' || !REQUEST_KEY_REGEX.test(raw)) {
    return { ok: false };
  }
  return { ok: true, key: raw };
}

export interface TaSubmissionDto extends SubmissionRecord {
  readonly studentUsername: string;
  readonly constraintVerdicts: readonly StoredConstraintVerdict[];
}

/** What the student may see of these submissions of one lab, including the mark after appeals. */
export function toStudentViews(
  store: SqliteStore,
  lab: LabDetailRecord,
  submissions: readonly SubmissionRecord[]
): readonly StudentSubmissionDto[] {
  // Before Publish the mapper hides everything these two would add, and students poll this view.
  const published = lab.publishedAt !== null;
  const reviewDetails = published ? store.listReviewQueueDetailsByLab(lab.labId) : [];
  const appeals = published ? store.listAppealsByLab(lab.labId) : [];
  return submissions.map((sub) => toStudentSubmissionDto(sub, lab, reviewDetails, appeals));
}

export function submitLabSolution(
  store: SqliteStore,
  principal: Principal,
  rawLabId: string,
  rawBody: unknown,
  traceparent?: string,
  rawRequestKey?: string | readonly string[]
): ServiceResult<EnqueueOnceOutput> {
  if (!UUID_REGEX.test(rawLabId)) {
    return {
      ok: false,
      slug: 'invalid-lab-id',
      detail: "Path parameter 'labId' must be a valid UUID."
    };
  }
  const normalizedLabId = rawLabId.toLowerCase();
  const lab = store.getLabDetail(normalizedLabId);
  if (!lab || !principal.classIds.includes(lab.classId)) {
    return {
      ok: false,
      slug: 'lab-not-found',
      detail: `No accessible lab found for ID '${normalizedLabId}'.`
    };
  }

  const requestKey = parseRequestKey(rawRequestKey);
  if (!requestKey.ok) {
    return {
      ok: false,
      slug: 'invalid-request',
      detail: "Header 'Idempotency-Key' must be 1 to 128 visible ASCII characters, sent once."
    };
  }
  // A retry gets what the first request made, even if the deadline or Publish came in between.
  if (requestKey.key !== undefined) {
    const earlier = store.findSubmissionByRequestKey(lab.labId, principal.userId, requestKey.key);
    if (earlier) {
      return { ok: true, data: { submission: earlier, replayed: true } };
    }
  }

  const body = asRecord(rawBody);
  const sourceCode = body ? readNonEmptyString(body, 'sourceCode') : undefined;
  if (!sourceCode) {
    return { ok: false, slug: 'invalid-request', detail: "Field 'sourceCode' is required." };
  }

  if (Buffer.byteLength(sourceCode, 'utf8') > MAX_SUBMISSION_BYTES) {
    return {
      ok: false,
      slug: 'submission-too-large',
      detail: 'Submission source code exceeds the 64 KB limit (FAQ-05).'
    };
  }

  if (lab.deadline !== null && Date.now() > Date.parse(lab.deadline)) {
    return {
      ok: false,
      slug: 'deadline-passed',
      detail: 'This lab is past its submission deadline (FAQ-03).'
    };
  }

  // A later submission would replace the one already marked (FAQ-02).
  if (lab.publishedAt !== null) {
    return {
      ok: false,
      slug: 'lab-already-published',
      detail: 'The marks of this lab are published, so it takes no more submissions.'
    };
  }

  const created = store.enqueueSubmissionOnce({
    labId: lab.labId,
    studentId: principal.userId,
    sourceCode,
    ...(traceparent !== undefined ? { traceparent } : {}),
    ...(requestKey.key !== undefined ? { requestKey: requestKey.key } : {})
  });

  return { ok: true, data: created };
}

export function listSubmissionsForLab(
  store: SqliteStore,
  principal: Principal,
  rawLabId: string
): ServiceResult<readonly (StudentSubmissionDto | TaSubmissionDto)[]> {
  if (!UUID_REGEX.test(rawLabId)) {
    return {
      ok: false,
      slug: 'invalid-lab-id',
      detail: "Path parameter 'labId' must be a valid UUID."
    };
  }
  const normalizedLabId = rawLabId.toLowerCase();
  const lab = store.getLabDetail(normalizedLabId);
  if (!lab || !principal.classIds.includes(lab.classId)) {
    return {
      ok: false,
      slug: 'lab-not-found',
      detail: `No accessible lab found for ID '${normalizedLabId}'.`
    };
  }

  if (principal.role === 'student') {
    const ownSubs = store.listSubmissionsByLab(normalizedLabId, principal.userId);
    return { ok: true, data: toStudentViews(store, lab, ownSubs) };
  }

  const allSubs = store.listSubmissionsByLab(normalizedLabId);
  return {
    ok: true,
    data: allSubs.map((sub) => ({
      ...sub,
      studentUsername: store.getUserById(sub.studentId)?.username ?? sub.studentId,
      constraintVerdicts: store.listConstraintVerdictsBySubmission(sub.submissionId)
    }))
  };
}

export function getSubmissionForPrincipal(
  store: SqliteStore,
  principal: Principal,
  rawSubmissionId: string
): ServiceResult<StudentSubmissionDto | TaSubmissionDto> {
  if (!UUID_REGEX.test(rawSubmissionId)) {
    return {
      ok: false,
      slug: 'invalid-request',
      detail: "Path parameter 'submissionId' must be a valid UUID."
    };
  }

  const normalizedId = rawSubmissionId.toLowerCase();
  const sub = store.getSubmissionById(normalizedId);
  if (!sub) {
    return {
      ok: false,
      slug: 'submission-not-found',
      detail: `No accessible submission found for ID '${normalizedId}'.`
    };
  }

  const lab = store.getLabDetail(sub.labId);
  if (!lab || !principal.classIds.includes(lab.classId)) {
    return {
      ok: false,
      slug: 'submission-not-found',
      detail: `No accessible submission found for ID '${sub.submissionId}'.`
    };
  }

  if (principal.role === 'student') {
    const view = sub.studentId === principal.userId ? toStudentViews(store, lab, [sub])[0] : null;
    if (!view) {
      return {
        ok: false,
        slug: 'submission-not-found',
        detail: `No accessible submission found for ID '${sub.submissionId}'.`
      };
    }
    return { ok: true, data: view };
  }

  return {
    ok: true,
    data: {
      ...sub,
      studentUsername: store.getUserById(sub.studentId)?.username ?? sub.studentId,
      constraintVerdicts: store.listConstraintVerdictsBySubmission(sub.submissionId)
    }
  };
}
