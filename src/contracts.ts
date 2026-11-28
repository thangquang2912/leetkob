// Shared contracts between Sandbox (TV1), Backend/Worker (TV2), and Checker/LLM (TV3).

export type JudgeVerdict = 'AC' | 'WA' | 'TLE' | 'MLE' | 'RE' | 'CE';

export type TestCaseVerdict = Exclude<JudgeVerdict, 'CE'>;

export interface SandboxTestCase {
  readonly testIndex: number;
  readonly input: string;
  readonly expectedOutput: string;
}

export interface SandboxTestResult {
  readonly testIndex: number;
  readonly verdict: TestCaseVerdict;
  readonly timeMs: number;
  readonly memoryKb?: number;
}

export interface SandboxJudgeRequest {
  readonly sourceCode: string;
  readonly tests: readonly SandboxTestCase[];
  readonly cpuTimeLimitMs: number;
  readonly memoryLimitMb: number;
  readonly outputLimitBytes?: number;
}

export interface SandboxJudgeResult {
  readonly verdict: JudgeVerdict;
  readonly compileOutput?: string;
  readonly testResults: readonly SandboxTestResult[];
}

export type SandboxJudgeFn = (request: SandboxJudgeRequest) => Promise<SandboxJudgeResult>;

export interface LabConstraintSpec {
  readonly id: string;
  readonly text: string;
  readonly deduction: number;
}

export interface EvidenceLine {
  readonly line: number;
  readonly text: string;
}

export type ConstraintVerdictKind = 'pass' | 'violation' | 'unsure';

export type ConstraintDecider = 'hard_rule' | 'model' | 'limit';

export type UnsureReason =
  'model_unsure' | 'schema_invalid' | 'timeout' | 'evidence_mismatch' | 'cost_cap' | 'model_off';

export interface ConstraintVerdictResult {
  readonly constraintId: string;
  readonly verdict: ConstraintVerdictKind;
  readonly evidence: readonly EvidenceLine[];
  readonly decidedBy: ConstraintDecider;
  readonly unsureReason?: UnsureReason;
  readonly reason?: string;
}

export interface LlmCallLogRecord {
  readonly timestamp: string;
  readonly solution: string;
  readonly constraintsSent: readonly string[];
  readonly prompt: string;
  readonly model: string;
  readonly providerRequestId: string | null;
  readonly promptTokens: number;
  readonly outputTokens: number;
  readonly latencyMs: number;
  readonly estimatedCostUsd: number;
  readonly rawResponse?: string;
  readonly error?: string;
}

export interface ConstraintCheckerRequest {
  readonly submissionId: string;
  readonly labId: string;
  readonly statement: string;
  readonly sourceCode: string;
  readonly constraints: readonly LabConstraintSpec[];
  readonly labCostCapUsd?: number;
  readonly currentLabCostUsd?: number;
  readonly modelOff?: boolean;
}

export interface ConstraintCheckerResult {
  readonly verdicts: readonly ConstraintVerdictResult[];
  readonly callLogs: readonly LlmCallLogRecord[];
  readonly totalCostUsd: number;
}

export type ConstraintCheckerFn = (
  request: ConstraintCheckerRequest
) => Promise<ConstraintCheckerResult>;
