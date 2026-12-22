import type {
  ConstraintDecider,
  ConstraintVerdictKind,
  ConstraintVerdictResult,
  EvidenceLine,
  JudgeVerdict,
  LabConstraintSpec,
  LlmCallLogRecord,
  SandboxTestCase,
  SandboxTestResult,
  UnsureReason
} from '../contracts.js';
import type { LabRecord, ReviewReason, ReviewStatus, UserRole } from '../types.js';

export type SubmissionStatus = 'queued' | 'judging' | 'judged' | 'error';
export type JudgeJobStatus = 'queued' | 'running' | 'done' | 'failed';
export type TaVerdictChoice = 'pass' | 'violation';

export interface UserRecord {
  readonly userId: string;
  readonly username: string;
  readonly passwordHash: string;
  readonly role: UserRole;
  readonly displayName: string;
  readonly createdAt: string;
}

export interface ClassRecord {
  readonly classId: string;
  readonly name: string;
  readonly inviteCode: string | null;
  readonly createdAt: string;
}

export interface LabSummaryRecord extends LabRecord {
  readonly className: string;
  readonly publishedAt: string | null;
  readonly pendingReviewCount?: number;
}

export interface LabDetailRecord extends LabRecord {
  readonly className: string;
  readonly statement: string;
  readonly deadline: string | null;
  readonly cpuTimeLimitMs: number;
  readonly memoryLimitMb: number;
  readonly publishedAt: string | null;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly tests: readonly SandboxTestCase[];
  readonly constraints: readonly LabConstraintSpec[];
}

export type PublishLabOutcome =
  | { readonly ok: true; readonly publishedAt: string }
  | { readonly ok: false; readonly blockedBy: 'deadline'; readonly deadline: string }
  | { readonly ok: false; readonly blockedBy: 'judging'; readonly count: number }
  | {
      readonly ok: false;
      readonly blockedBy: 'reviews';
      readonly count: number;
      readonly sampledNow: number;
    };

export interface SubmissionRecord {
  readonly submissionId: string;
  readonly labId: string;
  readonly studentId: string;
  readonly sourceCode: string;
  readonly status: SubmissionStatus;
  readonly judgeVerdict: JudgeVerdict | null;
  readonly compileOutput: string | null;
  readonly submittedAt: string;
  readonly judgedAt: string | null;
  readonly testResults: readonly SandboxTestResult[];
  /** Whether this is the student's latest submission to the lab, the only one that is marked. */
  readonly counted: boolean;
}

export interface JudgeJobRecord {
  readonly jobId: string;
  readonly submissionId: string;
  readonly status: JudgeJobStatus;
  readonly workerId: string | null;
  readonly attempts: number;
  readonly errorMessage: string | null;
  readonly createdAt: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
}

export interface StoredConstraintVerdict {
  readonly submissionId: string;
  readonly constraintId: string;
  readonly verdict: ConstraintVerdictKind;
  readonly evidence: readonly EvidenceLine[];
  readonly deduction: number;
  readonly decidedBy: ConstraintDecider;
  readonly unsureReason: UnsureReason | null;
  readonly reason: string | null;
  readonly updatedAt: string;
}

export interface ReviewQueueDetailRecord {
  readonly reviewId: string;
  readonly labId: string;
  readonly submissionId: string;
  readonly studentId: string;
  readonly studentUsername: string;
  readonly constraintId: string;
  readonly constraintText: string;
  readonly verdict: ConstraintVerdictKind;
  readonly evidence: readonly EvidenceLine[];
  readonly deduction: number;
  readonly decidedBy: ConstraintDecider;
  readonly unsureReason: UnsureReason | null;
  readonly modelReason: string | null;
  readonly reason: ReviewReason;
  readonly status: ReviewStatus;
  readonly taVerdict: TaVerdictChoice | null;
  readonly taEvidence: readonly EvidenceLine[] | null;
  readonly taNote: string | null;
  readonly sourceCode: string;
  readonly queuedAt: string;
  readonly reviewedBy: string | null;
  readonly reviewedAt: string | null;
}

export interface CreateUserInput {
  readonly userId?: string;
  readonly username: string;
  readonly passwordHash: string;
  readonly role: UserRole;
  readonly displayName: string;
}

export interface CreateClassInput {
  readonly classId?: string;
  readonly name: string;
  readonly inviteCode?: string | null;
}

export interface CreateLabInput {
  readonly labId?: string;
  readonly classId: string;
  readonly title: string;
  readonly statement: string;
  readonly deadline?: string | null;
  readonly cpuTimeLimitMs?: number;
  readonly memoryLimitMb?: number;
  readonly createdBy: string;
  readonly tests: readonly SandboxTestCase[];
  readonly constraints: readonly LabConstraintSpec[];
}

export interface EnqueueSubmissionInput {
  readonly submissionId?: string;
  readonly jobId?: string;
  readonly labId: string;
  readonly studentId: string;
  readonly sourceCode: string;
  readonly traceparent?: string;
  /** The client's Idempotency-Key. A second request with the same key makes nothing new. */
  readonly requestKey?: string;
}

export interface QueueMetricsSnapshot {
  readonly depth: number;
  readonly oldestAgeSeconds: number;
}

export interface LabModelCostEntry {
  readonly labId: string;
  readonly totalCostUsd: number;
}

export interface EnqueueSubmissionOutput {
  readonly submissionId: string;
  readonly jobId: string;
  readonly status: 'queued';
  readonly submittedAt: string;
}

/** What one submit request did: made a submission, or found the one its key already made. */
export interface EnqueueOnceOutput {
  readonly submission: EnqueueSubmissionOutput;
  readonly replayed: boolean;
}

/** Counts for one lab, for a TA to check a load test (docs/contract/lab-stats.md). */
export interface LabStatsRecord {
  readonly submissions: {
    readonly total: number;
    readonly queued: number;
    readonly judging: number;
    readonly judged: number;
    readonly error: number;
  };
  readonly students: {
    readonly withSubmissions: number;
    readonly withMoreThanOne: number;
  };
  readonly verdicts: {
    readonly pass: number;
    readonly violation: number;
    readonly unsure: number;
  };
  readonly model: {
    readonly calls: number;
    readonly failedCalls: number;
    readonly submissions: number;
    readonly costUsd: number;
  };
}

export interface SaveJudgeOnlyInput {
  readonly jobId: string;
  readonly submissionId: string;
  readonly judgeVerdict: Exclude<JudgeVerdict, 'AC'>;
  readonly compileOutput?: string;
  readonly testResults: readonly SandboxTestResult[];
}

export interface AcceptedReviewEntryInput {
  readonly constraintId: string;
  readonly reason: ReviewReason;
}

export interface SaveAcceptedEvaluationInput {
  readonly jobId: string;
  readonly labId: string;
  readonly submissionId: string;
  readonly testResults: readonly SandboxTestResult[];
  readonly verdicts: readonly ConstraintVerdictResult[];
  readonly reviewEntries: readonly AcceptedReviewEntryInput[];
  readonly callLogs: readonly LlmCallLogRecord[];
}

export interface TaReviewDecisionInput {
  readonly labId: string;
  readonly reviewId: string;
  readonly actorId: string;
  readonly verdict: TaVerdictChoice;
  readonly evidence: readonly EvidenceLine[];
  readonly note?: string | null;
}

export type AppealStatus = 'open' | 'accepted' | 'rejected';
export type AppealAction = 'opened' | 'accepted' | 'rejected' | 'reopened';

export interface AppealEventRecord {
  readonly action: AppealAction;
  readonly actorName: string;
  readonly reason: string;
  readonly createdAt: string;
}

export interface AppealRecord {
  readonly appealId: string;
  readonly labId: string;
  readonly submissionId: string;
  readonly constraintId: string;
  readonly studentId: string;
  readonly message: string;
  readonly status: AppealStatus;
  readonly createdAt: string;
  readonly events: readonly AppealEventRecord[];
}

export interface OpenAppealInput {
  readonly labId: string;
  readonly submissionId: string;
  readonly constraintId: string;
  readonly studentId: string;
  readonly message: string;
}

export interface ChangeAppealInput {
  readonly appealId: string;
  readonly actorId: string;
  readonly action: Exclude<AppealAction, 'opened'>;
  readonly reason: string;
}
