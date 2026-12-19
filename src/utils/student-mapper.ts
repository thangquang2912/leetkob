import type { EvidenceLine } from '../contracts.js';
import type {
  AppealRecord,
  LabDetailRecord,
  ReviewQueueDetailRecord,
  SubmissionRecord
} from '../db/sqlite-store.js';
import { type AppealDto, toAppealDto } from './appeal-mapper.js';

export const STUDENT_REVIEW_NOTICE =
  'Accepted submissions are checked by syntax-aware hard rules and an LLM (receiving only the problem statement, constraints, and code with comments, names, and student IDs removed). The model never sets deductions; a TA reviews verdicts before marks are published.';

export interface StudentPublishedDeductionDto {
  readonly constraintId: string;
  readonly constraintText: string;
  readonly deduction: number;
  readonly evidence: readonly EvidenceLine[];
  readonly note: string | null;
  /** True once an appeal is accepted: the deduction stays listed but no longer counts. */
  readonly waived: boolean;
  readonly appeal: AppealDto | null;
}

export interface StudentSubmissionDto {
  readonly submissionId: string;
  readonly labId: string;
  readonly status: SubmissionRecord['status'];
  readonly judgeVerdict: SubmissionRecord['judgeVerdict'];
  readonly compileOutput: string | null;
  readonly submittedAt: string;
  readonly judgedAt: string | null;
  readonly testResults: SubmissionRecord['testResults'];
  /** False once the student submits again: only the latest submission is marked (FAQ-02). */
  readonly counted: boolean;
  readonly deductions: readonly StudentPublishedDeductionDto[] | null;
  readonly finalScore: number | null;
}

/**
 * Formats a submission for a student caller.
 * Enforces FAQ-08: before Publish, all constraint verdicts, evidence, and deductions are strictly hidden.
 * After Publish, only TA-confirmed violation deductions are revealed (never rejected suggestions or unsure).
 * A submission that does not count, or that still has undecided items, stays hidden the same way.
 * A deduction whose appeal was accepted is waived and does not count in the final score.
 */
export function toStudentSubmissionDto(
  submission: SubmissionRecord,
  lab: LabDetailRecord,
  labReviewDetails: readonly ReviewQueueDetailRecord[],
  labAppeals: readonly AppealRecord[]
): StudentSubmissionDto {
  const base = {
    submissionId: submission.submissionId,
    labId: submission.labId,
    status: submission.status,
    judgeVerdict: submission.judgeVerdict,
    compileOutput: submission.compileOutput,
    submittedAt: submission.submittedAt,
    judgedAt: submission.judgedAt,
    testResults: submission.testResults,
    counted: submission.counted
  };

  const ownReviews = labReviewDetails.filter((r) => r.submissionId === submission.submissionId);
  if (
    submission.status !== 'judged' ||
    !submission.counted ||
    lab.publishedAt === null ||
    ownReviews.some((r) => r.status === 'pending')
  ) {
    return {
      ...base,
      deductions: null,
      finalScore: null
    };
  }

  if (submission.judgeVerdict !== 'AC') {
    return {
      ...base,
      deductions: [],
      finalScore: 0
    };
  }

  const deductions: StudentPublishedDeductionDto[] = [];
  for (const item of ownReviews) {
    if (item.taVerdict === 'violation') {
      const appeal = labAppeals.find(
        (a) => a.submissionId === submission.submissionId && a.constraintId === item.constraintId
      );
      deductions.push({
        constraintId: item.constraintId,
        constraintText: item.constraintText,
        deduction: item.deduction,
        evidence: item.taEvidence ?? item.evidence,
        note: item.taNote,
        waived: appeal?.status === 'accepted',
        appeal: appeal ? toAppealDto(appeal) : null
      });
    }
  }

  const totalDeduction = deductions.reduce(
    (sum, item) => sum + (item.waived ? 0 : item.deduction),
    0
  );
  return {
    ...base,
    deductions,
    finalScore: Math.max(0, 10 - totalDeduction)
  };
}
