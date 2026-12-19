export type UserRole = 'admin' | 'ta' | 'student';
export type JudgeVerdict = 'AC' | 'WA' | 'TLE' | 'MLE' | 'RE' | 'CE';
export type ConstraintVerdictKind = 'pass' | 'violation' | 'unsure';
export type ConstraintDecider = 'hard_rule' | 'model' | 'limit';
export type ReviewReason = 'violation' | 'unsure' | 'sampled_pass';

export interface ClassDto {
  readonly classId: string;
  readonly name: string;
  readonly inviteCode: string | null;
  readonly createdAt: string;
}

export interface UserProfileDto {
  readonly userId: string;
  readonly username: string;
  readonly displayName: string;
  readonly role: UserRole;
  readonly classIds: readonly string[];
  readonly classes?: readonly ClassDto[];
}

export interface LoginResponseDto {
  readonly token: string;
  readonly user: UserProfileDto;
}

export interface LabSummaryDto {
  readonly labId: string;
  readonly classId: string;
  readonly title: string;
  readonly className?: string;
  readonly publishedAt?: string | null;
  readonly pendingReviewCount?: number;
}

export interface LabConstraintDto {
  readonly id: string;
  readonly text: string;
  readonly deduction: number;
}

export interface SandboxTestDto {
  readonly testIndex: number;
  readonly input: string;
  readonly expectedOutput: string;
}

export interface TaLabDetailDto extends LabSummaryDto {
  readonly className?: string;
  readonly statement: string;
  readonly deadline: string | null;
  readonly cpuTimeLimitMs: number;
  readonly memoryLimitMb: number;
  readonly publishedAt: string | null;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly tests: readonly SandboxTestDto[];
  readonly constraints: readonly LabConstraintDto[];
}

export interface StudentLabDetailDto extends LabSummaryDto {
  readonly className?: string;
  readonly statement: string;
  readonly deadline: string | null;
  readonly cpuTimeLimitMs: number;
  readonly memoryLimitMb: number;
  readonly publishedAt: string | null;
  readonly constraints: readonly LabConstraintDto[];
  readonly reviewNotice: string;
}

export interface EvidenceLineDto {
  readonly line: number;
  readonly text: string;
}

export interface ReviewQueueItemDto {
  readonly reviewId: string;
  readonly submissionId: string;
  readonly reason: ReviewReason;
  readonly queuedAt: string;
  readonly constraintId?: string;
  readonly constraintText?: string;
  readonly verdict?: ConstraintVerdictKind;
  readonly evidence?: readonly EvidenceLineDto[];
  readonly deduction?: number;
  readonly decidedBy?: ConstraintDecider;
  readonly unsureReason?: string | null;
  readonly modelReason?: string | null;
  readonly studentId?: string;
  readonly studentUsername?: string;
  readonly sourceCode?: string;
}

export interface ReviewQueuePageDto {
  readonly items: readonly ReviewQueueItemDto[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly hasNext: boolean;
}

export interface SubmissionTestResultDto {
  readonly testIndex: number;
  readonly verdict: Exclude<JudgeVerdict, 'CE'>;
  readonly timeMs: number;
  readonly memoryKb?: number;
}

export interface AppealEventDto {
  readonly action: 'opened' | 'accepted' | 'rejected' | 'reopened';
  readonly actor: string;
  readonly reason: string;
  readonly createdAt: string;
}

export interface AppealDto {
  readonly appealId: string;
  readonly constraintId: string;
  readonly status: 'open' | 'accepted' | 'rejected';
  readonly message: string;
  readonly createdAt: string;
  readonly events: readonly AppealEventDto[];
}

export interface LabAppealDto extends AppealDto {
  readonly submissionId: string;
  readonly studentUsername: string;
  readonly constraintText: string;
  readonly deduction: number;
  readonly evidence: readonly EvidenceLineDto[];
  readonly taNote: string | null;
  readonly sourceCode: string;
  readonly finalScore: number | null;
}

export interface StudentPublishedDeductionDto {
  readonly constraintId: string;
  readonly constraintText: string;
  readonly deduction: number;
  readonly evidence: readonly EvidenceLineDto[];
  readonly note: string | null;
  readonly waived: boolean;
  readonly appeal: AppealDto | null;
}

export interface StudentSubmissionDto {
  readonly submissionId: string;
  readonly labId: string;
  readonly status: 'queued' | 'judging' | 'judged' | 'error';
  readonly judgeVerdict: JudgeVerdict | null;
  readonly compileOutput: string | null;
  readonly submittedAt: string;
  readonly judgedAt: string | null;
  readonly counted: boolean;
  readonly testResults: readonly SubmissionTestResultDto[];
  readonly deductions: readonly StudentPublishedDeductionDto[] | null;
  readonly finalScore: number | null;
}

export interface TaConstraintVerdictDto {
  readonly constraintId: string;
  readonly verdict: ConstraintVerdictKind;
  readonly deduction: number;
  readonly decidedBy: ConstraintDecider;
  readonly evidence: readonly EvidenceLineDto[];
  readonly unsureReason: string | null;
}

export interface TaSubmissionDto {
  readonly submissionId: string;
  readonly labId: string;
  readonly studentId: string;
  readonly studentUsername: string;
  readonly status: 'queued' | 'judging' | 'judged' | 'error';
  readonly judgeVerdict: JudgeVerdict | null;
  readonly submittedAt: string;
  readonly judgedAt: string | null;
  readonly counted: boolean;
  readonly constraintVerdicts: readonly TaConstraintVerdictDto[];
}

export interface AlertState {
  readonly kind: 'ok' | 'error';
  readonly message: string;
}

export interface VersionInfoDto {
  readonly commit: string;
  readonly shortCommit: string;
  readonly tag: string | null;
  readonly ref: string | null;
  readonly builtAt: string | null;
}
