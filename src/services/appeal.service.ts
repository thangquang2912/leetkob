// Appeals against published deductions. The checks run in the order docs/contract/appeals.md lists.

import type { EvidenceLine } from '../contracts.js';
import type { AppealRecord, SqliteStore } from '../db/sqlite-store.js';
import type { Principal } from '../types.js';
import { type AppealDto, toAppealDto } from '../utils/appeal-mapper.js';
import { asRecord, readNonEmptyString, UUID_REGEX } from '../utils/validation.js';
import { toStudentViews } from './submission.service.js';
import type { ServiceResult } from './types.js';

const MAX_TEXT_LENGTH = 2000;
const APPEAL_WINDOW_DAYS = 7; // FAQ-13

export interface LabAppealDto extends AppealDto {
  readonly submissionId: string;
  readonly studentUsername: string;
  readonly constraintText: string;
  readonly deduction: number;
  readonly evidence: readonly EvidenceLine[];
  readonly taNote: string | null;
  readonly sourceCode: string;
  readonly finalScore: number | null;
}

type Failure = Extract<ServiceResult<never>, { ok: false }>;

function invalid(detail: string): Failure {
  return { ok: false, slug: 'invalid-request', detail };
}

function readText(body: Record<string, unknown> | undefined, field: string): string | undefined {
  const text = body ? readNonEmptyString(body, field)?.trim() : undefined;
  return text !== undefined && text.length <= MAX_TEXT_LENGTH ? text : undefined;
}

function textRule(field: string): string {
  return `Field '${field}' is required, with 1 to ${String(MAX_TEXT_LENGTH)} characters.`;
}

export function openAppeal(
  store: SqliteStore,
  principal: Principal,
  rawSubmissionId: string,
  rawBody: unknown
): ServiceResult<AppealDto> {
  if (!UUID_REGEX.test(rawSubmissionId)) {
    return invalid("Path parameter 'submissionId' must be a valid UUID.");
  }
  const submissionId = rawSubmissionId.toLowerCase();
  const submission = store.getSubmissionById(submissionId);
  const lab = submission ? store.getLabDetail(submission.labId) : undefined;
  if (
    !submission ||
    !lab ||
    submission.studentId !== principal.userId ||
    !principal.classIds.includes(lab.classId)
  ) {
    return {
      ok: false,
      slug: 'submission-not-found',
      detail: `No accessible submission found for ID '${submissionId}'.`
    };
  }

  const body = asRecord(rawBody);
  const constraintId = body ? readNonEmptyString(body, 'constraintId') : undefined;
  if (constraintId === undefined) {
    return invalid("Field 'constraintId' is required.");
  }
  const message = readText(body, 'message');
  if (message === undefined) {
    return invalid(textRule('message'));
  }

  // Before any check on the constraint: an early appeal must not reveal an unpublished verdict.
  if (lab.publishedAt === null) {
    return {
      ok: false,
      slug: 'lab-not-published',
      detail: 'You can appeal a deduction only after the TA has published the marks of this lab.'
    };
  }

  if (Date.now() > Date.parse(lab.publishedAt) + APPEAL_WINDOW_DAYS * 86_400_000) {
    return {
      ok: false,
      slug: 'appeal-window-closed',
      detail: `Appeals are accepted for ${String(APPEAL_WINDOW_DAYS)} days after the marks are published (FAQ-13).`
    };
  }

  const view = toStudentViews(store, lab, [submission])[0];
  if (!view?.deductions?.some((d) => d.constraintId === constraintId)) {
    return {
      ok: false,
      slug: 'constraint-not-deducted',
      detail: 'This submission has no deduction for the given constraint.'
    };
  }

  const appeal = store.openAppeal({
    labId: lab.labId,
    submissionId,
    constraintId,
    studentId: principal.userId,
    message
  });
  if (!appeal) {
    return {
      ok: false,
      slug: 'appeal-already-exists',
      detail: 'This deduction has already been appealed.'
    };
  }
  return { ok: true, data: toAppealDto(appeal) };
}

export function listLabAppeals(
  store: SqliteStore,
  principal: Principal,
  rawLabId: string
): ServiceResult<readonly LabAppealDto[]> {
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

  const appeals = store.listAppealsByLab(labId);
  if (appeals.length === 0) {
    return { ok: true, data: [] };
  }
  const appealedIds = new Set(appeals.map((a) => a.submissionId));
  const appealed = store.listSubmissionsByLab(labId).filter((s) => appealedIds.has(s.submissionId));
  const submissions = new Map(appealed.map((s) => [s.submissionId, s]));
  const views = new Map(toStudentViews(store, lab, appealed).map((v) => [v.submissionId, v]));

  return {
    ok: true,
    data: appeals.map((appeal) => {
      const view = views.get(appeal.submissionId);
      const deduction = view?.deductions?.find((d) => d.constraintId === appeal.constraintId);
      const constraint = lab.constraints.find((c) => c.id === appeal.constraintId);
      return {
        ...toAppealDto(appeal),
        submissionId: appeal.submissionId,
        studentUsername: store.getUserById(appeal.studentId)?.username ?? appeal.studentId,
        constraintText: constraint?.text ?? appeal.constraintId,
        deduction: deduction?.deduction ?? 0,
        evidence: deduction?.evidence ?? [],
        taNote: deduction?.note ?? null,
        sourceCode: submissions.get(appeal.submissionId)?.sourceCode ?? '',
        finalScore: view?.finalScore ?? null
      };
    })
  };
}

function findAppealForTa(
  store: SqliteStore,
  principal: Principal,
  rawAppealId: string
): ServiceResult<AppealRecord> {
  if (!UUID_REGEX.test(rawAppealId)) {
    return invalid("Path parameter 'appealId' must be a valid UUID.");
  }
  const appeal = store.getAppealById(rawAppealId);
  const lab = appeal ? store.getLabDetail(appeal.labId) : undefined;
  if (!appeal || !lab || !principal.classIds.includes(lab.classId)) {
    return {
      ok: false,
      slug: 'appeal-not-found',
      detail: `No accessible appeal found for ID '${rawAppealId.toLowerCase()}'.`
    };
  }
  return { ok: true, data: appeal };
}

export function decideAppeal(
  store: SqliteStore,
  principal: Principal,
  rawAppealId: string,
  rawBody: unknown
): ServiceResult<AppealDto> {
  const found = findAppealForTa(store, principal, rawAppealId);
  if (!found.ok) {
    return found;
  }
  const body = asRecord(rawBody);
  const decision = body?.['decision'];
  if (decision !== 'accept' && decision !== 'reject') {
    return invalid("Field 'decision' must be 'accept' or 'reject'.");
  }
  const reason = readText(body, 'reason');
  if (reason === undefined) {
    return invalid(textRule('reason'));
  }

  const changed = store.changeAppeal({
    appealId: found.data.appealId,
    actorId: principal.userId,
    action: decision === 'accept' ? 'accepted' : 'rejected',
    reason
  });
  if (!changed) {
    return {
      ok: false,
      slug: 'appeal-not-open',
      detail: 'Only an open appeal can be accepted or rejected.'
    };
  }
  return { ok: true, data: toAppealDto(changed) };
}

export function reopenAppeal(
  store: SqliteStore,
  principal: Principal,
  rawAppealId: string,
  rawBody: unknown,
  reopenEnabled: boolean
): ServiceResult<AppealDto> {
  const found = findAppealForTa(store, principal, rawAppealId);
  if (!found.ok) {
    return found;
  }
  const reason = readText(asRecord(rawBody), 'reason');
  if (reason === undefined) {
    return invalid(textRule('reason'));
  }
  if (!reopenEnabled) {
    return {
      ok: false,
      slug: 'appeal-reopen-not-allowed',
      detail: 'A decided appeal is final on this deployment.'
    };
  }

  const changed = store.changeAppeal({
    appealId: found.data.appealId,
    actorId: principal.userId,
    action: 'reopened',
    reason
  });
  if (!changed) {
    return {
      ok: false,
      slug: 'appeal-not-rejected',
      detail: 'Only a rejected appeal can be reopened.'
    };
  }
  return { ok: true, data: toAppealDto(changed) };
}
