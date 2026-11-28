import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite';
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
  TestCaseVerdict,
  UnsureReason
} from '../contracts.js';
import type {
  LabRecord,
  Principal,
  ReviewQueueRecord,
  ReviewQueueStore,
  ReviewReason,
  ReviewStatus,
  UserRole
} from '../types.js';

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

export interface LabDetailRecord extends LabRecord {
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
}

export interface EnqueueSubmissionOutput {
  readonly submissionId: string;
  readonly jobId: string;
  readonly status: 'queued';
  readonly submittedAt: string;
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

type DbRow = Record<string, SQLOutputValue>;

function reqStr(val: SQLOutputValue | undefined, field: string): string {
  if (typeof val !== 'string') {
    throw new Error(`Expected string for column '${field}'`);
  }
  return val;
}

function optStr(val: SQLOutputValue | undefined): string | null {
  if (val === undefined || val === null) {
    return null;
  }
  if (typeof val !== 'string') {
    throw new Error('Expected string or null column value');
  }
  return val;
}

function reqNum(val: SQLOutputValue | undefined, field: string): number {
  if (typeof val !== 'number') {
    throw new Error(`Expected number for column '${field}'`);
  }
  return val;
}

function optNum(val: SQLOutputValue | undefined): number | null {
  if (val === undefined || val === null) {
    return null;
  }
  if (typeof val !== 'number') {
    throw new Error('Expected number or null column value');
  }
  return val;
}

function parseEvidenceJson(raw: string): EvidenceLine[] {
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

function parseStringArrayJson(raw: string): string[] {
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed) || !parsed.every((v) => typeof v === 'string')) {
    throw new Error('Invalid string array JSON');
  }
  return parsed;
}

function mapJudgeJobRow(row: DbRow): JudgeJobRecord {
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

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  user_id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin', 'ta', 'student')),
  display_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT
);

CREATE TABLE IF NOT EXISTS classes (
  class_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  invite_code TEXT UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS class_members (
  class_id TEXT NOT NULL REFERENCES classes(class_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('ta', 'student')),
  PRIMARY KEY (class_id, user_id)
);

CREATE TABLE IF NOT EXISTS labs (
  lab_id TEXT PRIMARY KEY,
  class_id TEXT NOT NULL REFERENCES classes(class_id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  statement TEXT NOT NULL,
  deadline TEXT,
  cpu_time_limit_ms INTEGER NOT NULL DEFAULT 1000,
  memory_limit_mb INTEGER NOT NULL DEFAULT 256,
  published_at TEXT,
  created_by TEXT NOT NULL REFERENCES users(user_id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS lab_tests (
  test_id TEXT PRIMARY KEY,
  lab_id TEXT NOT NULL REFERENCES labs(lab_id) ON DELETE CASCADE,
  test_index INTEGER NOT NULL,
  input_text TEXT NOT NULL,
  expected_output TEXT NOT NULL,
  UNIQUE (lab_id, test_index)
);

CREATE TABLE IF NOT EXISTS lab_constraints (
  constraint_id TEXT NOT NULL,
  lab_id TEXT NOT NULL REFERENCES labs(lab_id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  deduction REAL NOT NULL,
  sort_order INTEGER NOT NULL,
  PRIMARY KEY (lab_id, constraint_id)
);

CREATE TABLE IF NOT EXISTS submissions (
  submission_id TEXT PRIMARY KEY,
  lab_id TEXT NOT NULL REFERENCES labs(lab_id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES users(user_id),
  source_code TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('queued', 'judging', 'judged', 'error')),
  judge_verdict TEXT,
  compile_output TEXT,
  submitted_at TEXT NOT NULL,
  judged_at TEXT
);

CREATE TABLE IF NOT EXISTS submission_test_results (
  submission_id TEXT NOT NULL REFERENCES submissions(submission_id) ON DELETE CASCADE,
  test_index INTEGER NOT NULL,
  verdict TEXT NOT NULL,
  time_ms INTEGER NOT NULL,
  memory_kb INTEGER,
  PRIMARY KEY (submission_id, test_index)
);

CREATE TABLE IF NOT EXISTS judge_jobs (
  job_id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL UNIQUE REFERENCES submissions(submission_id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK(status IN ('queued', 'running', 'done', 'failed')),
  worker_id TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS constraint_verdicts (
  submission_id TEXT NOT NULL REFERENCES submissions(submission_id) ON DELETE CASCADE,
  constraint_id TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK(verdict IN ('pass', 'violation', 'unsure')),
  evidence_json TEXT NOT NULL,
  deduction REAL NOT NULL,
  decided_by TEXT NOT NULL CHECK(decided_by IN ('hard_rule', 'model', 'limit')),
  unsure_reason TEXT,
  reason TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (submission_id, constraint_id)
);

CREATE TABLE IF NOT EXISTS review_queue (
  review_id TEXT PRIMARY KEY,
  lab_id TEXT NOT NULL REFERENCES labs(lab_id) ON DELETE CASCADE,
  submission_id TEXT NOT NULL REFERENCES submissions(submission_id) ON DELETE CASCADE,
  constraint_id TEXT NOT NULL,
  reason TEXT NOT NULL CHECK(reason IN ('violation', 'unsure', 'sampled_pass')),
  status TEXT NOT NULL CHECK(status IN ('pending', 'reviewed')),
  ta_verdict TEXT CHECK(ta_verdict IN ('pass', 'violation') OR ta_verdict IS NULL),
  ta_evidence_json TEXT,
  ta_note TEXT,
  reviewed_by TEXT REFERENCES users(user_id),
  reviewed_at TEXT,
  queued_at TEXT NOT NULL,
  UNIQUE (submission_id, constraint_id)
);

CREATE TABLE IF NOT EXISTS llm_call_logs (
  call_id TEXT PRIMARY KEY,
  lab_id TEXT NOT NULL REFERENCES labs(lab_id) ON DELETE CASCADE,
  submission_id TEXT NOT NULL REFERENCES submissions(submission_id) ON DELETE CASCADE,
  solution TEXT NOT NULL,
  constraints_sent_json TEXT NOT NULL,
  prompt TEXT NOT NULL,
  model TEXT NOT NULL,
  provider_request_id TEXT,
  prompt_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  latency_ms INTEGER NOT NULL,
  estimated_cost_usd REAL NOT NULL,
  raw_response TEXT,
  error TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  audit_id TEXT PRIMARY KEY,
  lab_id TEXT NOT NULL REFERENCES labs(lab_id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL REFERENCES users(user_id),
  action TEXT NOT NULL,
  target_id TEXT NOT NULL,
  old_value_json TEXT,
  new_value_json TEXT,
  created_at TEXT NOT NULL
);
`;

export class SqliteStore implements ReviewQueueStore {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath, {
      timeout: 5000,
      enableForeignKeyConstraints: true
    });
    this.db.exec(
      'PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;'
    );
    this.db.exec(SCHEMA_SQL);
  }

  close(): void {
    this.db.close();
  }

  private runInTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  createUser(input: CreateUserInput): UserRecord {
    const userId = (input.userId ?? randomUUID()).toLowerCase();
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO users (user_id, username, password_hash, role, display_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(userId, input.username, input.passwordHash, input.role, input.displayName, createdAt);
    return {
      userId,
      username: input.username,
      passwordHash: input.passwordHash,
      role: input.role,
      displayName: input.displayName,
      createdAt
    };
  }

  getUserByUsername(username: string): UserRecord | undefined {
    const row = this.db
      .prepare(
        `SELECT user_id, username, password_hash, role, display_name, created_at
         FROM users WHERE username = ?`
      )
      .get(username);
    if (!row) {
      return undefined;
    }
    return {
      userId: reqStr(row['user_id'], 'user_id'),
      username: reqStr(row['username'], 'username'),
      passwordHash: reqStr(row['password_hash'], 'password_hash'),
      role: reqStr(row['role'], 'role') as UserRole,
      displayName: reqStr(row['display_name'], 'display_name'),
      createdAt: reqStr(row['created_at'], 'created_at')
    };
  }

  getUserById(userId: string): UserRecord | undefined {
    const row = this.db
      .prepare(
        `SELECT user_id, username, password_hash, role, display_name, created_at
         FROM users WHERE user_id = ?`
      )
      .get(userId.toLowerCase());
    if (!row) {
      return undefined;
    }
    return {
      userId: reqStr(row['user_id'], 'user_id'),
      username: reqStr(row['username'], 'username'),
      passwordHash: reqStr(row['password_hash'], 'password_hash'),
      role: reqStr(row['role'], 'role') as UserRole,
      displayName: reqStr(row['display_name'], 'display_name'),
      createdAt: reqStr(row['created_at'], 'created_at')
    };
  }

  createSession(userId: string, token: string, expiresAt: string | null = null): void {
    this.db
      .prepare(
        `INSERT INTO sessions (token, user_id, created_at, expires_at)
         VALUES (?, ?, ?, ?)`
      )
      .run(token, userId.toLowerCase(), new Date().toISOString(), expiresAt);
  }

  getPrincipalByToken(token: string): Principal | undefined {
    const row = this.db
      .prepare(
        `SELECT u.user_id, u.role, s.expires_at
         FROM sessions s
         JOIN users u ON u.user_id = s.user_id
         WHERE s.token = ?`
      )
      .get(token);
    if (!row) {
      return undefined;
    }
    const expiresAt = optStr(row['expires_at']);
    if (expiresAt !== null && Date.parse(expiresAt) <= Date.now()) {
      return undefined;
    }
    const userId = reqStr(row['user_id'], 'user_id');
    const role = reqStr(row['role'], 'role') as UserRole;
    const classRows = this.db
      .prepare(`SELECT class_id FROM class_members WHERE user_id = ? ORDER BY class_id ASC`)
      .all(userId);
    const classIds = classRows.map((c) => reqStr(c['class_id'], 'class_id'));
    return { userId, role, classIds };
  }

  createClass(input: CreateClassInput): ClassRecord {
    const classId = (input.classId ?? randomUUID()).toLowerCase();
    const createdAt = new Date().toISOString();
    const inviteCode = input.inviteCode ?? null;
    this.db
      .prepare(
        `INSERT INTO classes (class_id, name, invite_code, created_at)
         VALUES (?, ?, ?, ?)`
      )
      .run(classId, input.name, inviteCode, createdAt);
    return { classId, name: input.name, inviteCode, createdAt };
  }

  addClassMember(classId: string, userId: string, role: 'ta' | 'student'): void {
    this.db
      .prepare(
        `INSERT INTO class_members (class_id, user_id, role)
         VALUES (?, ?, ?)
         ON CONFLICT (class_id, user_id) DO UPDATE SET role = excluded.role`
      )
      .run(classId.toLowerCase(), userId.toLowerCase(), role);
  }

  listClassesForUser(userId: string, role: UserRole): readonly ClassRecord[] {
    const rows =
      role === 'admin'
        ? this.db
            .prepare(
              `SELECT class_id, name, invite_code, created_at FROM classes ORDER BY name ASC`
            )
            .all()
        : this.db
            .prepare(
              `SELECT c.class_id, c.name, c.invite_code, c.created_at
               FROM classes c
               JOIN class_members m ON m.class_id = c.class_id
               WHERE m.user_id = ?
               ORDER BY c.name ASC`
            )
            .all(userId.toLowerCase());
    return rows.map((row) => ({
      classId: reqStr(row['class_id'], 'class_id'),
      name: reqStr(row['name'], 'name'),
      inviteCode: optStr(row['invite_code']),
      createdAt: reqStr(row['created_at'], 'created_at')
    }));
  }

  createLab(input: CreateLabInput): LabDetailRecord {
    const labId = (input.labId ?? randomUUID()).toLowerCase();
    const classId = input.classId.toLowerCase();
    const createdBy = input.createdBy.toLowerCase();
    const createdAt = new Date().toISOString();
    const deadline = input.deadline ?? null;
    const cpuTimeLimitMs = input.cpuTimeLimitMs ?? 1000;
    const memoryLimitMb = input.memoryLimitMb ?? 256;

    this.runInTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO labs (
             lab_id, class_id, title, statement, deadline,
             cpu_time_limit_ms, memory_limit_mb, published_at, created_by, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
        )
        .run(
          labId,
          classId,
          input.title,
          input.statement,
          deadline,
          cpuTimeLimitMs,
          memoryLimitMb,
          createdBy,
          createdAt
        );

      const insertTest = this.db.prepare(
        `INSERT INTO lab_tests (test_id, lab_id, test_index, input_text, expected_output)
         VALUES (?, ?, ?, ?, ?)`
      );
      for (const t of input.tests) {
        insertTest.run(randomUUID().toLowerCase(), labId, t.testIndex, t.input, t.expectedOutput);
      }

      const insertConstraint = this.db.prepare(
        `INSERT INTO lab_constraints (constraint_id, lab_id, text, deduction, sort_order)
         VALUES (?, ?, ?, ?, ?)`
      );
      input.constraints.forEach((c, idx) => {
        insertConstraint.run(c.id, labId, c.text, c.deduction, idx);
      });
    });

    return {
      labId,
      classId,
      title: input.title,
      statement: input.statement,
      deadline,
      cpuTimeLimitMs,
      memoryLimitMb,
      publishedAt: null,
      createdBy,
      createdAt,
      tests: input.tests.slice(),
      constraints: input.constraints.slice()
    };
  }

  getLabById(labId: string): Promise<LabRecord | undefined> {
    const row = this.db
      .prepare(`SELECT lab_id, class_id, title FROM labs WHERE lab_id = ?`)
      .get(labId.toLowerCase());
    if (!row) {
      return Promise.resolve(undefined);
    }
    return Promise.resolve({
      labId: reqStr(row['lab_id'], 'lab_id'),
      classId: reqStr(row['class_id'], 'class_id'),
      title: reqStr(row['title'], 'title')
    });
  }

  getLabDetail(labId: string): LabDetailRecord | undefined {
    const normalized = labId.toLowerCase();
    const row = this.db
      .prepare(
        `SELECT lab_id, class_id, title, statement, deadline,
                cpu_time_limit_ms, memory_limit_mb, published_at, created_by, created_at
         FROM labs WHERE lab_id = ?`
      )
      .get(normalized);
    if (!row) {
      return undefined;
    }

    const testRows = this.db
      .prepare(
        `SELECT test_index, input_text, expected_output
         FROM lab_tests WHERE lab_id = ? ORDER BY test_index ASC`
      )
      .all(normalized);
    const tests: SandboxTestCase[] = testRows.map((t) => ({
      testIndex: reqNum(t['test_index'], 'test_index'),
      input: reqStr(t['input_text'], 'input_text'),
      expectedOutput: reqStr(t['expected_output'], 'expected_output')
    }));

    const constraintRows = this.db
      .prepare(
        `SELECT constraint_id, text, deduction
         FROM lab_constraints WHERE lab_id = ? ORDER BY sort_order ASC, constraint_id ASC`
      )
      .all(normalized);
    const constraints: LabConstraintSpec[] = constraintRows.map((c) => ({
      id: reqStr(c['constraint_id'], 'constraint_id'),
      text: reqStr(c['text'], 'text'),
      deduction: reqNum(c['deduction'], 'deduction')
    }));

    return {
      labId: reqStr(row['lab_id'], 'lab_id'),
      classId: reqStr(row['class_id'], 'class_id'),
      title: reqStr(row['title'], 'title'),
      statement: reqStr(row['statement'], 'statement'),
      deadline: optStr(row['deadline']),
      cpuTimeLimitMs: reqNum(row['cpu_time_limit_ms'], 'cpu_time_limit_ms'),
      memoryLimitMb: reqNum(row['memory_limit_mb'], 'memory_limit_mb'),
      publishedAt: optStr(row['published_at']),
      createdBy: reqStr(row['created_by'], 'created_by'),
      createdAt: reqStr(row['created_at'], 'created_at'),
      tests,
      constraints
    };
  }

  listLabsForClassIds(classIds: readonly string[]): readonly LabRecord[] {
    if (classIds.length === 0) {
      return [];
    }
    const placeholders = classIds.map(() => '?').join(', ');
    const rows = this.db
      .prepare(
        `SELECT lab_id, class_id, title
         FROM labs
         WHERE class_id IN (${placeholders})
         ORDER BY created_at DESC`
      )
      .all(...classIds.map((id) => id.toLowerCase()));
    return rows.map((row) => ({
      labId: reqStr(row['lab_id'], 'lab_id'),
      classId: reqStr(row['class_id'], 'class_id'),
      title: reqStr(row['title'], 'title')
    }));
  }

  createSubmissionAndEnqueueJob(input: EnqueueSubmissionInput): EnqueueSubmissionOutput {
    const submissionId = (input.submissionId ?? randomUUID()).toLowerCase();
    const jobId = (input.jobId ?? randomUUID()).toLowerCase();
    const now = new Date().toISOString();

    this.runInTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO submissions (
             submission_id, lab_id, student_id, source_code, status,
             judge_verdict, compile_output, submitted_at, judged_at
           ) VALUES (?, ?, ?, ?, 'queued', NULL, NULL, ?, NULL)`
        )
        .run(
          submissionId,
          input.labId.toLowerCase(),
          input.studentId.toLowerCase(),
          input.sourceCode,
          now
        );

      this.db
        .prepare(
          `INSERT INTO judge_jobs (
             job_id, submission_id, status, worker_id, attempts,
             error_message, created_at, started_at, finished_at
           ) VALUES (?, ?, 'queued', NULL, 0, NULL, ?, NULL, NULL)`
        )
        .run(jobId, submissionId, now);
    });

    return {
      submissionId,
      jobId,
      status: 'queued',
      submittedAt: now
    };
  }

  getSubmissionById(submissionId: string): SubmissionRecord | undefined {
    const normalized = submissionId.toLowerCase();
    const row = this.db
      .prepare(
        `SELECT submission_id, lab_id, student_id, source_code, status,
                judge_verdict, compile_output, submitted_at, judged_at
         FROM submissions WHERE submission_id = ?`
      )
      .get(normalized);
    if (!row) {
      return undefined;
    }

    const testRows = this.db
      .prepare(
        `SELECT test_index, verdict, time_ms, memory_kb
         FROM submission_test_results WHERE submission_id = ? ORDER BY test_index ASC`
      )
      .all(normalized);
    const testResults: SandboxTestResult[] = testRows.map((t) => {
      const mem = optNum(t['memory_kb']);
      return {
        testIndex: reqNum(t['test_index'], 'test_index'),
        verdict: reqStr(t['verdict'], 'verdict') as TestCaseVerdict,
        timeMs: reqNum(t['time_ms'], 'time_ms'),
        ...(mem !== null ? { memoryKb: mem } : {})
      };
    });

    const rawVerdict = optStr(row['judge_verdict']);
    return {
      submissionId: reqStr(row['submission_id'], 'submission_id'),
      labId: reqStr(row['lab_id'], 'lab_id'),
      studentId: reqStr(row['student_id'], 'student_id'),
      sourceCode: reqStr(row['source_code'], 'source_code'),
      status: reqStr(row['status'], 'status') as SubmissionStatus,
      judgeVerdict: rawVerdict !== null ? (rawVerdict as JudgeVerdict) : null,
      compileOutput: optStr(row['compile_output']),
      submittedAt: reqStr(row['submitted_at'], 'submitted_at'),
      judgedAt: optStr(row['judged_at']),
      testResults
    };
  }

  listSubmissionsByLab(labId: string, studentId?: string): readonly SubmissionRecord[] {
    const rows =
      studentId !== undefined
        ? this.db
            .prepare(
              `SELECT submission_id FROM submissions
               WHERE lab_id = ? AND student_id = ?
               ORDER BY submitted_at DESC, submission_id ASC`
            )
            .all(labId.toLowerCase(), studentId.toLowerCase())
        : this.db
            .prepare(
              `SELECT submission_id FROM submissions
               WHERE lab_id = ?
               ORDER BY submitted_at DESC, submission_id ASC`
            )
            .all(labId.toLowerCase());

    const results: SubmissionRecord[] = [];
    for (const row of rows) {
      const sub = this.getSubmissionById(reqStr(row['submission_id'], 'submission_id'));
      if (sub) {
        results.push(sub);
      }
    }
    return results;
  }

  getJobBySubmissionId(submissionId: string): JudgeJobRecord | undefined {
    const row = this.db
      .prepare(
        `SELECT job_id, submission_id, status, worker_id, attempts,
                error_message, created_at, started_at, finished_at
         FROM judge_jobs WHERE submission_id = ?`
      )
      .get(submissionId.toLowerCase());
    return row ? mapJudgeJobRow(row) : undefined;
  }

  requeueRunningJobs(): number {
    const res = this.db
      .prepare(
        `UPDATE judge_jobs
         SET status = 'queued', worker_id = NULL, started_at = NULL
         WHERE status = 'running'`
      )
      .run();
    this.db
      .prepare(
        `UPDATE submissions
         SET status = 'queued'
         WHERE status = 'judging'
           AND submission_id IN (SELECT submission_id FROM judge_jobs WHERE status = 'queued')`
      )
      .run();
    return Number(res.changes);
  }

  claimNextQueuedJob(workerId: string): JudgeJobRecord | undefined {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const nextRow = this.db
        .prepare(
          `SELECT job_id
               FROM judge_jobs
               WHERE status = 'queued'
               ORDER BY created_at ASC, job_id ASC
               LIMIT 1`
        )
        .get();

      if (!nextRow) {
        this.db.exec('COMMIT');
        return undefined;
      }

      const jobId = reqStr(nextRow['job_id'], 'job_id');
      const now = new Date().toISOString();

      const updateResult = this.db
        .prepare(
          `UPDATE judge_jobs
               SET status = 'running',
                   worker_id = ?,
                   attempts = attempts + 1,
                   started_at = ?
               WHERE job_id = ? AND status = 'queued'`
        )
        .run(workerId, now, jobId);

      if (Number(updateResult.changes) === 0) {
        this.db.exec('COMMIT');
        return undefined;
      }

      const claimedRow = this.db
        .prepare(
          `SELECT job_id, submission_id, status, worker_id, attempts,
                      error_message, created_at, started_at, finished_at
               FROM judge_jobs
               WHERE job_id = ?`
        )
        .get(jobId);

      if (!claimedRow) {
        this.db.exec('COMMIT');
        return undefined;
      }

      const claimed = mapJudgeJobRow(claimedRow);
      this.db
        .prepare(`UPDATE submissions SET status = 'judging' WHERE submission_id = ?`)
        .run(claimed.submissionId);

      this.db.exec('COMMIT');
      return claimed;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  private replaceTestResults(
    submissionId: string,
    testResults: readonly SandboxTestResult[]
  ): void {
    this.db
      .prepare(`DELETE FROM submission_test_results WHERE submission_id = ?`)
      .run(submissionId);
    const insertTest = this.db.prepare(
      `INSERT INTO submission_test_results (submission_id, test_index, verdict, time_ms, memory_kb)
       VALUES (?, ?, ?, ?, ?)`
    );
    for (const tr of testResults) {
      insertTest.run(submissionId, tr.testIndex, tr.verdict, tr.timeMs, tr.memoryKb ?? null);
    }
  }

  saveJudgeOnlyResult(input: SaveJudgeOnlyInput): void {
    const now = new Date().toISOString();
    const submissionId = input.submissionId.toLowerCase();
    const jobId = input.jobId.toLowerCase();

    this.runInTransaction(() => {
      this.db
        .prepare(
          `UPDATE submissions
           SET status = 'judged',
               judge_verdict = ?,
               compile_output = ?,
               judged_at = ?
           WHERE submission_id = ?`
        )
        .run(input.judgeVerdict, input.compileOutput ?? null, now, submissionId);

      this.replaceTestResults(submissionId, input.testResults);

      this.db
        .prepare(
          `UPDATE judge_jobs
           SET status = 'done', error_message = NULL, finished_at = ?
           WHERE job_id = ?`
        )
        .run(now, jobId);
    });
  }

  saveAcceptedEvaluation(input: SaveAcceptedEvaluationInput): void {
    const now = new Date().toISOString();
    const submissionId = input.submissionId.toLowerCase();
    const labId = input.labId.toLowerCase();
    const jobId = input.jobId.toLowerCase();

    this.runInTransaction(() => {
      const constraintRows = this.db
        .prepare(`SELECT constraint_id, deduction FROM lab_constraints WHERE lab_id = ?`)
        .all(labId);
      const deductionMap = new Map<string, number>(
        constraintRows.map((row) => [
          reqStr(row['constraint_id'], 'constraint_id'),
          reqNum(row['deduction'], 'deduction')
        ])
      );

      this.db
        .prepare(
          `UPDATE submissions
           SET status = 'judged',
               judge_verdict = 'AC',
               compile_output = NULL,
               judged_at = ?
           WHERE submission_id = ?`
        )
        .run(now, submissionId);

      this.replaceTestResults(submissionId, input.testResults);

      const upsertVerdict = this.db.prepare(
        `INSERT INTO constraint_verdicts (
           submission_id, constraint_id, verdict, evidence_json,
           deduction, decided_by, unsure_reason, reason, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (submission_id, constraint_id) DO UPDATE SET
           verdict = excluded.verdict,
           evidence_json = excluded.evidence_json,
           deduction = excluded.deduction,
           decided_by = excluded.decided_by,
           unsure_reason = excluded.unsure_reason,
           reason = excluded.reason,
           updated_at = excluded.updated_at`
      );
      for (const v of input.verdicts) {
        const deduction = deductionMap.get(v.constraintId);
        if (deduction === undefined) {
          throw new Error(`Unknown constraint '${v.constraintId}' for lab '${labId}'`);
        }
        upsertVerdict.run(
          submissionId,
          v.constraintId,
          v.verdict,
          JSON.stringify(v.evidence),
          deduction,
          v.decidedBy,
          v.unsureReason ?? null,
          v.reason ?? null,
          now
        );
      }

      const targetConstraintIds = new Set(input.reviewEntries.map((r) => r.constraintId));
      const existingReviewRows = this.db
        .prepare(`SELECT review_id, constraint_id FROM review_queue WHERE submission_id = ?`)
        .all(submissionId);
      for (const existing of existingReviewRows) {
        const cid = reqStr(existing['constraint_id'], 'constraint_id');
        if (!targetConstraintIds.has(cid)) {
          this.db
            .prepare(`DELETE FROM review_queue WHERE review_id = ?`)
            .run(reqStr(existing['review_id'], 'review_id'));
        }
      }

      const upsertReview = this.db.prepare(
        `INSERT INTO review_queue (
           review_id, lab_id, submission_id, constraint_id, reason,
           status, ta_verdict, ta_evidence_json, ta_note, reviewed_by, reviewed_at, queued_at
         ) VALUES (?, ?, ?, ?, ?, 'pending', NULL, NULL, NULL, NULL, NULL, ?)
         ON CONFLICT (submission_id, constraint_id) DO UPDATE SET
           reason = excluded.reason`
      );
      for (const entry of input.reviewEntries) {
        upsertReview.run(
          randomUUID().toLowerCase(),
          labId,
          submissionId,
          entry.constraintId,
          entry.reason,
          now
        );
      }

      this.db.prepare(`DELETE FROM llm_call_logs WHERE submission_id = ?`).run(submissionId);
      const insertLog = this.db.prepare(
        `INSERT INTO llm_call_logs (
           call_id, lab_id, submission_id, solution, constraints_sent_json, prompt,
           model, provider_request_id, prompt_tokens, output_tokens, latency_ms,
           estimated_cost_usd, raw_response, error, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const log of input.callLogs) {
        insertLog.run(
          randomUUID().toLowerCase(),
          labId,
          submissionId,
          log.solution,
          JSON.stringify(log.constraintsSent),
          log.prompt,
          log.model,
          log.providerRequestId,
          log.promptTokens,
          log.outputTokens,
          log.latencyMs,
          log.estimatedCostUsd,
          log.rawResponse ?? null,
          log.error ?? null,
          log.timestamp
        );
      }

      this.db
        .prepare(
          `UPDATE judge_jobs
           SET status = 'done', error_message = NULL, finished_at = ?
           WHERE job_id = ?`
        )
        .run(now, jobId);
    });
  }

  markJobFailed(jobId: string, submissionId: string, errorMessage: string): void {
    const now = new Date().toISOString();
    this.runInTransaction(() => {
      this.db
        .prepare(
          `UPDATE judge_jobs
           SET status = 'failed', error_message = ?, finished_at = ?
           WHERE job_id = ?`
        )
        .run(errorMessage, now, jobId.toLowerCase());
      this.db
        .prepare(`UPDATE submissions SET status = 'error' WHERE submission_id = ?`)
        .run(submissionId.toLowerCase());
    });
  }

  hasSampledPassForLab(labId: string): boolean {
    const row = this.db
      .prepare(
        `SELECT 1 AS found FROM review_queue
         WHERE lab_id = ? AND reason = 'sampled_pass'
         LIMIT 1`
      )
      .get(labId.toLowerCase());
    return row !== undefined;
  }

  getLabTotalLlmCostUsd(labId: string): number {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(estimated_cost_usd), 0.0) AS total FROM llm_call_logs WHERE lab_id = ?`
      )
      .get(labId.toLowerCase());
    if (!row) {
      return 0;
    }
    return reqNum(row['total'], 'total');
  }

  listConstraintVerdictsBySubmission(submissionId: string): readonly StoredConstraintVerdict[] {
    const rows = this.db
      .prepare(
        `SELECT submission_id, constraint_id, verdict, evidence_json,
                deduction, decided_by, unsure_reason, reason, updated_at
         FROM constraint_verdicts
         WHERE submission_id = ?
         ORDER BY constraint_id ASC`
      )
      .all(submissionId.toLowerCase());
    return rows.map((row) => ({
      submissionId: reqStr(row['submission_id'], 'submission_id'),
      constraintId: reqStr(row['constraint_id'], 'constraint_id'),
      verdict: reqStr(row['verdict'], 'verdict') as ConstraintVerdictKind,
      evidence: parseEvidenceJson(reqStr(row['evidence_json'], 'evidence_json')),
      deduction: reqNum(row['deduction'], 'deduction'),
      decidedBy: reqStr(row['decided_by'], 'decided_by') as ConstraintDecider,
      unsureReason: optStr(row['unsure_reason']) as UnsureReason | null,
      reason: optStr(row['reason']),
      updatedAt: reqStr(row['updated_at'], 'updated_at')
    }));
  }

  listLlmCallLogsBySubmission(submissionId: string): readonly LlmCallLogRecord[] {
    const rows = this.db
      .prepare(
        `SELECT created_at, solution, constraints_sent_json, prompt, model,
                provider_request_id, prompt_tokens, output_tokens, latency_ms,
                estimated_cost_usd, raw_response, error
         FROM llm_call_logs
         WHERE submission_id = ?
         ORDER BY created_at ASC`
      )
      .all(submissionId.toLowerCase());
    return rows.map((row) => {
      const rawResponse = optStr(row['raw_response']);
      const error = optStr(row['error']);
      return {
        timestamp: reqStr(row['created_at'], 'created_at'),
        solution: reqStr(row['solution'], 'solution'),
        constraintsSent: parseStringArrayJson(
          reqStr(row['constraints_sent_json'], 'constraints_sent_json')
        ),
        prompt: reqStr(row['prompt'], 'prompt'),
        model: reqStr(row['model'], 'model'),
        providerRequestId: optStr(row['provider_request_id']),
        promptTokens: reqNum(row['prompt_tokens'], 'prompt_tokens'),
        outputTokens: reqNum(row['output_tokens'], 'output_tokens'),
        latencyMs: reqNum(row['latency_ms'], 'latency_ms'),
        estimatedCostUsd: reqNum(row['estimated_cost_usd'], 'estimated_cost_usd'),
        ...(rawResponse !== null ? { rawResponse } : {}),
        ...(error !== null ? { error } : {})
      };
    });
  }

  listReviewRecordsByLab(labId: string): Promise<readonly ReviewQueueRecord[]> {
    const rows = this.db
      .prepare(
        `SELECT review_id, lab_id, submission_id, reason, status, queued_at
         FROM review_queue
         WHERE lab_id = ?
         ORDER BY queued_at ASC, review_id ASC`
      )
      .all(labId.toLowerCase());
    return Promise.resolve(
      rows.map((row) => ({
        reviewId: reqStr(row['review_id'], 'review_id'),
        labId: reqStr(row['lab_id'], 'lab_id'),
        submissionId: reqStr(row['submission_id'], 'submission_id'),
        reason: reqStr(row['reason'], 'reason') as ReviewReason,
        status: reqStr(row['status'], 'status') as ReviewStatus,
        queuedAt: reqStr(row['queued_at'], 'queued_at')
      }))
    );
  }

  listReviewQueueDetailsByLab(labId: string): readonly ReviewQueueDetailRecord[] {
    const rows = this.db
      .prepare(
        `SELECT rq.review_id, rq.lab_id, rq.submission_id, s.student_id, u.username AS student_username,
                rq.constraint_id, lc.text AS constraint_text, cv.verdict, cv.evidence_json,
                cv.deduction, cv.decided_by, cv.unsure_reason, cv.reason AS model_reason,
                rq.reason, rq.status, rq.ta_verdict, rq.ta_evidence_json, rq.ta_note,
                s.source_code, rq.queued_at, rq.reviewed_by, rq.reviewed_at
         FROM review_queue rq
         JOIN submissions s ON s.submission_id = rq.submission_id
         JOIN users u ON u.user_id = s.student_id
         JOIN lab_constraints lc ON lc.lab_id = rq.lab_id AND lc.constraint_id = rq.constraint_id
         JOIN constraint_verdicts cv ON cv.submission_id = rq.submission_id AND cv.constraint_id = rq.constraint_id
         WHERE rq.lab_id = ?
         ORDER BY rq.queued_at ASC, rq.review_id ASC`
      )
      .all(labId.toLowerCase());

    return rows.map((row) => {
      const taEvidenceRaw = optStr(row['ta_evidence_json']);
      const taVerdictRaw = optStr(row['ta_verdict']);
      const unsureRaw = optStr(row['unsure_reason']);
      return {
        reviewId: reqStr(row['review_id'], 'review_id'),
        labId: reqStr(row['lab_id'], 'lab_id'),
        submissionId: reqStr(row['submission_id'], 'submission_id'),
        studentId: reqStr(row['student_id'], 'student_id'),
        studentUsername: reqStr(row['student_username'], 'student_username'),
        constraintId: reqStr(row['constraint_id'], 'constraint_id'),
        constraintText: reqStr(row['constraint_text'], 'constraint_text'),
        verdict: reqStr(row['verdict'], 'verdict') as ConstraintVerdictKind,
        evidence: parseEvidenceJson(reqStr(row['evidence_json'], 'evidence_json')),
        deduction: reqNum(row['deduction'], 'deduction'),
        decidedBy: reqStr(row['decided_by'], 'decided_by') as ConstraintDecider,
        unsureReason: unsureRaw !== null ? (unsureRaw as UnsureReason) : null,
        modelReason: optStr(row['model_reason']),
        reason: reqStr(row['reason'], 'reason') as ReviewReason,
        status: reqStr(row['status'], 'status') as ReviewStatus,
        taVerdict: taVerdictRaw !== null ? (taVerdictRaw as TaVerdictChoice) : null,
        taEvidence: taEvidenceRaw !== null ? parseEvidenceJson(taEvidenceRaw) : null,
        taNote: optStr(row['ta_note']),
        sourceCode: reqStr(row['source_code'], 'source_code'),
        queuedAt: reqStr(row['queued_at'], 'queued_at'),
        reviewedBy: optStr(row['reviewed_by']),
        reviewedAt: optStr(row['reviewed_at'])
      };
    });
  }

  countPendingReviewItems(labId: string): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM review_queue WHERE lab_id = ? AND status = 'pending'`)
      .get(labId.toLowerCase());
    return row ? reqNum(row['cnt'], 'cnt') : 0;
  }

  recordTaReviewDecision(input: TaReviewDecisionInput): boolean {
    const now = new Date().toISOString();
    const labId = input.labId.toLowerCase();
    const reviewId = input.reviewId.toLowerCase();
    const actorId = input.actorId.toLowerCase();

    return this.runInTransaction(() => {
      const existing = this.db
        .prepare(
          `SELECT status, ta_verdict, ta_evidence_json
           FROM review_queue WHERE review_id = ? AND lab_id = ?`
        )
        .get(reviewId, labId);
      if (!existing) {
        return false;
      }

      const evidenceJson = JSON.stringify(input.evidence);
      this.db
        .prepare(
          `UPDATE review_queue
           SET status = 'reviewed',
               ta_verdict = ?,
               ta_evidence_json = ?,
               ta_note = ?,
               reviewed_by = ?,
               reviewed_at = ?
           WHERE review_id = ? AND lab_id = ?`
        )
        .run(input.verdict, evidenceJson, input.note ?? null, actorId, now, reviewId, labId);

      this.db
        .prepare(
          `INSERT INTO audit_logs (
             audit_id, lab_id, actor_id, action, target_id, old_value_json, new_value_json, created_at
           ) VALUES (?, ?, ?, 'ta_review_decision', ?, ?, ?, ?)`
        )
        .run(
          randomUUID().toLowerCase(),
          labId,
          actorId,
          reviewId,
          JSON.stringify({
            status: optStr(existing['status']),
            taVerdict: optStr(existing['ta_verdict'])
          }),
          JSON.stringify({
            status: 'reviewed',
            taVerdict: input.verdict,
            evidence: input.evidence
          }),
          now
        );

      return true;
    });
  }

  publishLab(
    labId: string,
    actorId: string
  ): { ok: true; publishedAt: string } | { ok: false; pendingCount: number } {
    const normalizedLabId = labId.toLowerCase();
    const normalizedActorId = actorId.toLowerCase();

    return this.runInTransaction(() => {
      const row = this.db
        .prepare(`SELECT published_at FROM labs WHERE lab_id = ?`)
        .get(normalizedLabId);
      if (!row) {
        throw new Error(`Lab '${normalizedLabId}' does not exist`);
      }

      const existingPublishedAt = optStr(row['published_at']);
      if (existingPublishedAt !== null) {
        return { ok: true as const, publishedAt: existingPublishedAt };
      }

      const pendingRow = this.db
        .prepare(`SELECT COUNT(*) AS cnt FROM review_queue WHERE lab_id = ? AND status = 'pending'`)
        .get(normalizedLabId);
      const pendingCount = pendingRow ? reqNum(pendingRow['cnt'], 'cnt') : 0;
      if (pendingCount > 0) {
        return { ok: false as const, pendingCount };
      }

      const now = new Date().toISOString();
      this.db
        .prepare(`UPDATE labs SET published_at = ? WHERE lab_id = ?`)
        .run(now, normalizedLabId);
      this.db
        .prepare(
          `INSERT INTO audit_logs (
             audit_id, lab_id, actor_id, action, target_id, old_value_json, new_value_json, created_at
           ) VALUES (?, ?, ?, 'publish_lab', ?, NULL, ?, ?)`
        )
        .run(
          randomUUID().toLowerCase(),
          normalizedLabId,
          normalizedActorId,
          normalizedLabId,
          JSON.stringify({ publishedAt: now }),
          now
        );

      return { ok: true as const, publishedAt: now };
    });
  }
}
