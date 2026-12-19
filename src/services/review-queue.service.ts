import type { EvidenceLine } from '../contracts.js';
import type { ReviewQueueDetailRecord, SqliteStore, TaVerdictChoice } from '../db/sqlite-store.js';
import type {
  Principal,
  ReviewQueueItemDto,
  ReviewQueuePageDto,
  ReviewQueueRecord,
  ReviewQueueStore
} from '../types.js';
import {
  asRecord,
  parseEvidenceLines,
  parsePaginationFromRawUrl,
  UUID_REGEX
} from '../utils/validation.js';
import type { PassSampleOptions } from '../queue/pass-sample.js';
import type { ServiceResult } from './types.js';

export interface ReviewDecisionResult {
  readonly reviewId: string;
  readonly labId: string;
  readonly status: 'reviewed';
  readonly taVerdict: TaVerdictChoice;
  readonly evidence: readonly EvidenceLine[];
}

export interface PublishLabResult {
  readonly labId: string;
  readonly publishedAt: string;
}

function compareReviewRecords(a: ReviewQueueRecord, b: ReviewQueueRecord): number {
  const timeA = Date.parse(a.queuedAt);
  const timeB = Date.parse(b.queuedAt);
  if (timeA !== timeB) {
    return timeA - timeB;
  }
  return a.reviewId.toLowerCase().localeCompare(b.reviewId.toLowerCase());
}

function toItemDto(
  record: ReviewQueueRecord,
  detailMap?: ReadonlyMap<string, ReviewQueueDetailRecord>
): ReviewQueueItemDto {
  const base: ReviewQueueItemDto = {
    reviewId: record.reviewId.toLowerCase(),
    submissionId: record.submissionId.toLowerCase(),
    reason: record.reason,
    queuedAt: record.queuedAt
  };
  const detail = detailMap?.get(base.reviewId);
  if (!detail) {
    return base;
  }
  return {
    ...base,
    constraintId: detail.constraintId,
    constraintText: detail.constraintText,
    verdict: detail.verdict,
    evidence: detail.evidence,
    deduction: detail.deduction,
    decidedBy: detail.decidedBy,
    unsureReason: detail.unsureReason,
    modelReason: detail.modelReason,
    studentId: detail.studentId,
    studentUsername: detail.studentUsername,
    sourceCode: detail.sourceCode
  };
}

/**
 * Executes steps 3-6 of the PA#2 review-queue contract after authentication (step 1)
 * and role authorization (step 2) have already succeeded.
 */
export async function getReviewQueuePage(
  store: ReviewQueueStore,
  fullStore: SqliteStore | undefined,
  principal: Principal,
  rawLabId: string,
  rawUrl: string
): Promise<ServiceResult<ReviewQueuePageDto>> {
  // Step 3: Path parameter labId syntax check
  if (!UUID_REGEX.test(rawLabId)) {
    return {
      ok: false,
      slug: 'invalid-lab-id',
      detail: "Path parameter 'labId' must be a valid UUID."
    };
  }
  const normalizedLabId = rawLabId.toLowerCase();

  // Step 4: Lab existence & TA class ownership check
  let lab;
  try {
    lab = await store.getLabById(normalizedLabId);
  } catch {
    return {
      ok: false,
      slug: 'internal-error',
      detail: 'An unexpected error occurred while retrieving the review queue.'
    };
  }

  if (!lab || !principal.classIds.includes(lab.classId)) {
    return {
      ok: false,
      slug: 'lab-not-found',
      detail: `No accessible lab found for ID '${normalizedLabId}'.`
    };
  }

  // Step 5: Query parameter validation
  const pagination = parsePaginationFromRawUrl(rawUrl);
  if (!pagination.ok) {
    return {
      ok: false,
      slug: 'invalid-pagination',
      detail: pagination.detail
    };
  }

  // Step 6: Retrieve, filter pending, sort deterministically, and paginate
  let allRecords: readonly ReviewQueueRecord[];
  try {
    allRecords = await store.listReviewRecordsByLab(normalizedLabId);
  } catch {
    return {
      ok: false,
      slug: 'internal-error',
      detail: 'An unexpected error occurred while retrieving the review queue.'
    };
  }

  const detailMap = fullStore
    ? new Map(fullStore.listReviewQueueDetailsByLab(normalizedLabId).map((d) => [d.reviewId, d]))
    : undefined;

  const pendingSorted = allRecords
    .filter(
      (record) => record.status === 'pending' && record.labId.toLowerCase() === normalizedLabId
    )
    .slice()
    .sort(compareReviewRecords);

  const total = pendingSorted.length;
  const { page, pageSize } = pagination;
  const offset = (page - 1) * pageSize;
  const items =
    offset >= total
      ? []
      : pendingSorted.slice(offset, offset + pageSize).map((r) => toItemDto(r, detailMap));
  const hasNext = page * pageSize < total;

  return {
    ok: true,
    data: { items, page, pageSize, total, hasNext }
  };
}

export async function decideReviewItem(
  store: SqliteStore,
  principal: Principal,
  rawLabId: string,
  rawReviewId: string,
  rawBody: unknown
): Promise<ServiceResult<ReviewDecisionResult>> {
  if (!UUID_REGEX.test(rawLabId)) {
    return {
      ok: false,
      slug: 'invalid-lab-id',
      detail: "Path parameter 'labId' must be a valid UUID."
    };
  }
  if (!UUID_REGEX.test(rawReviewId)) {
    return {
      ok: false,
      slug: 'invalid-request',
      detail: "Path parameter 'reviewId' must be a valid UUID."
    };
  }

  const normalizedLabId = rawLabId.toLowerCase();
  const lab = await store.getLabById(normalizedLabId);
  if (!lab || !principal.classIds.includes(lab.classId)) {
    return {
      ok: false,
      slug: 'lab-not-found',
      detail: `No accessible lab found for ID '${normalizedLabId}'.`
    };
  }

  const body = asRecord(rawBody);
  const verdict = body ? body['verdict'] : undefined;
  if (!body || (verdict !== 'pass' && verdict !== 'violation')) {
    return {
      ok: false,
      slug: 'invalid-request',
      detail: "Field 'verdict' must be 'pass' or 'violation'."
    };
  }

  const evidence = parseEvidenceLines(body['evidence']);
  if (evidence === undefined) {
    return {
      ok: false,
      slug: 'invalid-request',
      detail: "Field 'evidence' must be an array of { line: integer >= 1, text: string }."
    };
  }
  if (verdict === 'violation' && evidence.length === 0) {
    return {
      ok: false,
      slug: 'invalid-request',
      detail: 'Confirming a violation requires at least one evidence line (FAQ-09).'
    };
  }

  const normalizedReviewId = rawReviewId.toLowerCase();
  const note = typeof body['note'] === 'string' ? body['note'].trim() : null;
  const outcome = store.recordTaReviewDecision({
    labId: normalizedLabId,
    reviewId: normalizedReviewId,
    actorId: principal.userId,
    verdict,
    evidence,
    note
  });

  if (outcome === 'final') {
    return {
      ok: false,
      slug: 'review-decision-final',
      detail: 'This decision is already published. Only an appeal can change it.'
    };
  }
  if (outcome === 'not-found') {
    return {
      ok: false,
      slug: 'review-not-found',
      detail: `No review item found with ID '${normalizedReviewId}' in lab '${normalizedLabId}'.`
    };
  }

  return {
    ok: true,
    data: {
      reviewId: normalizedReviewId,
      labId: normalizedLabId,
      status: 'reviewed',
      taVerdict: verdict,
      evidence
    }
  };
}

export async function publishLabMarks(
  store: SqliteStore,
  principal: Principal,
  rawLabId: string,
  sample?: PassSampleOptions
): Promise<ServiceResult<PublishLabResult>> {
  if (!UUID_REGEX.test(rawLabId)) {
    return {
      ok: false,
      slug: 'invalid-lab-id',
      detail: "Path parameter 'labId' must be a valid UUID."
    };
  }
  const normalizedLabId = rawLabId.toLowerCase();
  const lab = await store.getLabById(normalizedLabId);
  if (!lab || !principal.classIds.includes(lab.classId)) {
    return {
      ok: false,
      slug: 'lab-not-found',
      detail: `No accessible lab found for ID '${normalizedLabId}'.`
    };
  }

  const result = store.publishLab(normalizedLabId, principal.userId, sample);
  if (!result.ok) {
    if (result.blockedBy === 'deadline') {
      return {
        ok: false,
        slug: 'deadline-not-passed',
        detail: `Marks can be published only after the deadline, ${result.deadline} (FAQ-12).`
      };
    }
    if (result.blockedBy === 'judging') {
      return {
        ok: false,
        slug: 'publish-blocked',
        detail: `Cannot publish lab while ${String(result.count)} submission(s) are still being judged (FAQ-03).`
      };
    }
    const drew =
      result.sampledNow > 0
        ? `Drew ${String(result.sampledNow)} random pass verdict(s) (10% of passes, rounded up) for review. `
        : '';
    return {
      ok: false,
      slug: 'publish-blocked',
      detail: `${drew}Cannot publish lab while ${String(result.count)} queued review item(s) remain unreviewed (FAQ-12).`
    };
  }

  return {
    ok: true,
    data: {
      labId: normalizedLabId,
      publishedAt: result.publishedAt
    }
  };
}
