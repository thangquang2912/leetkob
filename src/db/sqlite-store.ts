import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_PASS_SAMPLE_RATE,
  pickRandomSample,
  sampleSize,
  type PassSampleOptions
} from '../queue/pass-sample.js';
import type {
  ConstraintDecider,
  ConstraintVerdictKind,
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
import {
  mapJudgeJobRow,
  optNum,
  optStr,
  parseEvidenceJson,
  parseStringArrayJson,
  reqNum,
  reqStr
} from './row-helpers.js';
import { SCHEMA_SQL } from './schema.js';
import type {
  AppealAction,
  AppealEventRecord,
  AppealRecord,
  AppealStatus,
  ChangeAppealInput,
  ClassRecord,
  CreateClassInput,
  CreateLabInput,
  CreateUserInput,
  EnqueueSubmissionInput,
  EnqueueOnceOutput,
  EnqueueSubmissionOutput,
  JudgeJobRecord,
  LabDetailRecord,
  LabStatsRecord,
  LabSummaryRecord,
  OpenAppealInput,
  PublishLabOutcome,
  ReviewQueueDetailRecord,
  SaveAcceptedEvaluationInput,
  SaveJudgeOnlyInput,
  StoredConstraintVerdict,
  SubmissionRecord,
  SubmissionStatus,
  TaReviewDecisionInput,
  TaVerdictChoice,
  UserRecord
} from './types.js';

export type * from './types.js';

/** The only status changes an appeal can make (docs/contract/appeals.md, section 1). */
const APPEAL_TRANSITIONS: Record<
  ChangeAppealInput['action'],
  { readonly from: AppealStatus; readonly to: AppealStatus }
> = {
  accepted: { from: 'open', to: 'accepted' },
  rejected: { from: 'open', to: 'rejected' },
  reopened: { from: 'rejected', to: 'open' }
};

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

  /** Sets a new password and signs the user out everywhere. */
  resetPassword(userId: string, passwordHash: string): void {
    const id = userId.toLowerCase();
    this.runInTransaction(() => {
      this.db.prepare(`UPDATE users SET password_hash = ? WHERE user_id = ?`).run(passwordHash, id);
      this.db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(id);
    });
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

  getClassById(classId: string): ClassRecord | undefined {
    const row = this.db
      .prepare(`SELECT class_id, name, invite_code, created_at FROM classes WHERE class_id = ?`)
      .get(classId.toLowerCase());
    if (!row) {
      return undefined;
    }
    return {
      classId: reqStr(row['class_id'], 'class_id'),
      name: reqStr(row['name'], 'name'),
      inviteCode: optStr(row['invite_code']),
      createdAt: reqStr(row['created_at'], 'created_at')
    };
  }

  getClassByName(name: string): ClassRecord | undefined {
    const row = this.db
      .prepare(`SELECT class_id, name, invite_code, created_at FROM classes WHERE name = ?`)
      .get(name);
    if (!row) {
      return undefined;
    }
    return {
      classId: reqStr(row['class_id'], 'class_id'),
      name: reqStr(row['name'], 'name'),
      inviteCode: optStr(row['invite_code']),
      createdAt: reqStr(row['created_at'], 'created_at')
    };
  }

  listAllLabs(): readonly LabRecord[] {
    const rows = this.db
      .prepare(`SELECT lab_id, class_id, title FROM labs ORDER BY created_at DESC`)
      .all();
    return rows.map((row) => ({
      labId: reqStr(row['lab_id'], 'lab_id'),
      classId: reqStr(row['class_id'], 'class_id'),
      title: reqStr(row['title'], 'title')
    }));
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

  listLabSummaries(
    classIds: readonly string[] | null,
    includePendingCount: boolean
  ): readonly LabSummaryRecord[] {
    if (classIds !== null && classIds.length === 0) {
      return [];
    }
    const whereClause =
      classIds !== null ? `WHERE l.class_id IN (${classIds.map(() => '?').join(', ')})` : '';
    const params = classIds !== null ? classIds.map((id) => id.toLowerCase()) : [];

    const rows = includePendingCount
      ? this.db
          .prepare(
            `SELECT l.lab_id, l.class_id, c.name AS class_name, l.title, l.published_at,
                    COALESCE(rq.pending_cnt, 0) AS pending_cnt
             FROM labs l
             JOIN classes c ON c.class_id = l.class_id
             LEFT JOIN (
               SELECT q.lab_id, COUNT(*) AS pending_cnt
               FROM review_queue q
               JOIN counted_submissions c ON c.submission_id = q.submission_id
               WHERE q.status = 'pending'
               GROUP BY q.lab_id
             ) rq ON rq.lab_id = l.lab_id
             ${whereClause}
             ORDER BY l.created_at DESC`
          )
          .all(...params)
      : this.db
          .prepare(
            `SELECT l.lab_id, l.class_id, c.name AS class_name, l.title, l.published_at
             FROM labs l
             JOIN classes c ON c.class_id = l.class_id
             ${whereClause}
             ORDER BY l.created_at DESC`
          )
          .all(...params);

    return rows.map((row) => ({
      labId: reqStr(row['lab_id'], 'lab_id'),
      classId: reqStr(row['class_id'], 'class_id'),
      className: reqStr(row['class_name'], 'class_name'),
      title: reqStr(row['title'], 'title'),
      publishedAt: optStr(row['published_at']),
      ...(includePendingCount
        ? { pendingReviewCount: reqNum(row['pending_cnt'], 'pending_cnt') }
        : {})
    }));
  }

  createLab(input: CreateLabInput): LabDetailRecord {
    const labId = (input.labId ?? randomUUID()).toLowerCase();
    const classId = input.classId.toLowerCase();
    const className = this.getClassById(classId)?.name ?? '';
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
      className,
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
        `SELECT l.lab_id, l.class_id, c.name AS class_name, l.title, l.statement, l.deadline,
                l.cpu_time_limit_ms, l.memory_limit_mb, l.published_at, l.created_by, l.created_at
         FROM labs l
         JOIN classes c ON c.class_id = l.class_id
         WHERE l.lab_id = ?`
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
      className: reqStr(row['class_name'], 'class_name'),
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
    return this.runInTransaction(() => this.insertSubmissionAndJob(input));
  }

  /**
   * Like createSubmissionAndEnqueueJob, except that a request key already used by this student for
   * this lab returns the submission that key made, and makes nothing new. The check and the insert
   * run in one transaction, so two requests with one key cannot both create a submission.
   */
  enqueueSubmissionOnce(input: EnqueueSubmissionInput): EnqueueOnceOutput {
    const requestKey = input.requestKey;
    if (requestKey === undefined) {
      return { submission: this.createSubmissionAndEnqueueJob(input), replayed: false };
    }
    return this.runInTransaction(() => {
      const existing = this.findSubmissionByRequestKey(input.labId, input.studentId, requestKey);
      if (existing) {
        return { submission: existing, replayed: true };
      }
      const created = this.insertSubmissionAndJob(input);
      this.db
        .prepare(
          `INSERT INTO submission_requests (lab_id, student_id, request_key, submission_id, created_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(
          input.labId.toLowerCase(),
          input.studentId.toLowerCase(),
          requestKey,
          created.submissionId,
          created.submittedAt
        );
      return { submission: created, replayed: false };
    });
  }

  /** The submission a student's request key made for a lab, as the first request returned it. */
  findSubmissionByRequestKey(
    labId: string,
    studentId: string,
    requestKey: string
  ): EnqueueSubmissionOutput | undefined {
    const row = this.db
      .prepare(
        `SELECT s.submission_id, j.job_id, s.submitted_at
         FROM submission_requests r
         JOIN submissions s ON s.submission_id = r.submission_id
         JOIN judge_jobs j ON j.submission_id = s.submission_id
         WHERE r.lab_id = ? AND r.student_id = ? AND r.request_key = ?`
      )
      .get(labId.toLowerCase(), studentId.toLowerCase(), requestKey);
    if (!row) {
      return undefined;
    }
    return {
      submissionId: reqStr(row['submission_id'], 'submission_id'),
      jobId: reqStr(row['job_id'], 'job_id'),
      status: 'queued',
      submittedAt: reqStr(row['submitted_at'], 'submitted_at')
    };
  }

  /** Call only inside a transaction: the submission, its job and its trace go in together. */
  private insertSubmissionAndJob(input: EnqueueSubmissionInput): EnqueueSubmissionOutput {
    const submissionId = (input.submissionId ?? randomUUID()).toLowerCase();
    const jobId = (input.jobId ?? randomUUID()).toLowerCase();
    const now = new Date().toISOString();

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

    if (input.traceparent !== undefined && input.traceparent.trim() !== '') {
      this.db
        .prepare(
          `INSERT INTO job_trace_contexts (job_id, traceparent)
           VALUES (?, ?)`
        )
        .run(jobId, input.traceparent.trim());
    }

    return { submissionId, jobId, status: 'queued', submittedAt: now };
  }

  getSubmissionById(submissionId: string): SubmissionRecord | undefined {
    const normalized = submissionId.toLowerCase();
    const row = this.db
      .prepare(
        `SELECT submission_id, lab_id, student_id, source_code, status,
                judge_verdict, compile_output, submitted_at, judged_at,
                EXISTS (SELECT 1 FROM counted_submissions c
                         WHERE c.submission_id = submissions.submission_id) AS counted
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
      testResults,
      counted: reqNum(row['counted'], 'counted') === 1
    };
  }

  listSubmissionsByLab(labId: string, studentId?: string): readonly SubmissionRecord[] {
    const rows =
      studentId !== undefined
        ? this.db
            .prepare(
              `SELECT submission_id FROM submissions
               WHERE lab_id = ? AND student_id = ?
               ORDER BY submitted_at DESC, rowid DESC`
            )
            .all(labId.toLowerCase(), studentId.toLowerCase())
        : this.db
            .prepare(
              `SELECT submission_id FROM submissions
               WHERE lab_id = ?
               ORDER BY submitted_at DESC, rowid DESC`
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

  getLabStats(labId: string): LabStatsRecord {
    const id = labId.toLowerCase();
    const count = (sql: string): number => {
      const row = this.db.prepare(sql).get(id);
      return row ? reqNum(row['n'], 'n') : 0;
    };
    const byKey = (sql: string): ReadonlyMap<string, number> =>
      new Map(
        this.db
          .prepare(sql)
          .all(id)
          .map((row) => [reqStr(row['k'], 'k'), reqNum(row['n'], 'n')] as const)
      );

    const status = byKey(
      `SELECT status AS k, COUNT(*) AS n FROM submissions WHERE lab_id = ? GROUP BY status`
    );
    const verdict = byKey(
      `SELECT v.verdict AS k, COUNT(*) AS n
       FROM constraint_verdicts v JOIN submissions s ON s.submission_id = v.submission_id
       WHERE s.lab_id = ? GROUP BY v.verdict`
    );
    const model = this.db
      .prepare(
        `SELECT COUNT(*) AS calls,
                COALESCE(SUM(CASE WHEN error IS NOT NULL THEN 1 ELSE 0 END), 0) AS failed,
                COUNT(DISTINCT submission_id) AS submissions,
                COALESCE(SUM(estimated_cost_usd), 0.0) AS cost
         FROM llm_call_logs WHERE lab_id = ?`
      )
      .get(id);
    const of = (map: ReadonlyMap<string, number>, key: string): number => map.get(key) ?? 0;

    return {
      submissions: {
        total: [...status.values()].reduce((a, b) => a + b, 0),
        queued: of(status, 'queued'),
        judging: of(status, 'judging'),
        judged: of(status, 'judged'),
        error: of(status, 'error')
      },
      students: {
        withSubmissions: count(
          `SELECT COUNT(DISTINCT student_id) AS n FROM submissions WHERE lab_id = ?`
        ),
        withMoreThanOne: count(
          `SELECT COUNT(*) AS n FROM (
             SELECT student_id FROM submissions WHERE lab_id = ?
             GROUP BY student_id HAVING COUNT(*) > 1
           )`
        )
      },
      verdicts: {
        pass: of(verdict, 'pass'),
        violation: of(verdict, 'violation'),
        unsure: of(verdict, 'unsure')
      },
      model: {
        calls: model ? reqNum(model['calls'], 'calls') : 0,
        failedCalls: model ? reqNum(model['failed'], 'failed') : 0,
        submissions: model ? reqNum(model['submissions'], 'submissions') : 0,
        costUsd: model ? reqNum(model['cost'], 'cost') : 0
      }
    };
  }

  getJobTraceparent(jobId: string): string | undefined {
    const row = this.db
      .prepare(`SELECT traceparent FROM job_trace_contexts WHERE job_id = ?`)
      .get(jobId.toLowerCase());
    if (!row) {
      return undefined;
    }
    return reqStr(row['traceparent'], 'traceparent');
  }

  getQueueMetrics(nowMs: number = Date.now()): {
    readonly depth: number;
    readonly oldestAgeSeconds: number;
  } {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS depth, MIN(created_at) AS oldest_created_at
         FROM judge_jobs
         WHERE status = 'queued'`
      )
      .get();
    if (!row) {
      return { depth: 0, oldestAgeSeconds: 0 };
    }
    const depth = reqNum(row['depth'], 'depth');
    const oldestRaw = row['oldest_created_at'];
    if (depth === 0 || typeof oldestRaw !== 'string' || oldestRaw === '') {
      return { depth, oldestAgeSeconds: 0 };
    }
    const oldestMs = Date.parse(oldestRaw);
    if (!Number.isFinite(oldestMs)) {
      return { depth, oldestAgeSeconds: 0 };
    }
    return {
      depth,
      oldestAgeSeconds: Math.max(0, (nowMs - oldestMs) / 1000)
    };
  }

  getLabModelCosts(): readonly { readonly labId: string; readonly totalCostUsd: number }[] {
    const rows = this.db
      .prepare(
        `SELECT lab_id, COALESCE(SUM(estimated_cost_usd), 0.0) AS total
         FROM llm_call_logs
         GROUP BY lab_id`
      )
      .all();
    return rows.map((row) => ({
      labId: reqStr(row['lab_id'], 'lab_id'),
      totalCostUsd: reqNum(row['total'], 'total')
    }));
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
        `SELECT q.review_id, q.lab_id, q.submission_id, q.reason, q.status, q.queued_at
         FROM review_queue q
         JOIN counted_submissions c ON c.submission_id = q.submission_id
         WHERE q.lab_id = ?
         ORDER BY q.queued_at ASC, q.review_id ASC`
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
         JOIN counted_submissions c ON c.submission_id = rq.submission_id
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
      .prepare(
        `SELECT COUNT(*) AS cnt
           FROM review_queue q JOIN counted_submissions c ON c.submission_id = q.submission_id
          WHERE q.lab_id = ? AND q.status = 'pending'`
      )
      .get(labId.toLowerCase());
    return row ? reqNum(row['cnt'], 'cnt') : 0;
  }

  /**
   * Records a TA decision. Once the lab is published, a decision already made is final, because the
   * student has seen it: only an appeal changes it. Items still pending can always be decided.
   */
  recordTaReviewDecision(input: TaReviewDecisionInput): 'recorded' | 'not-found' | 'final' {
    const now = new Date().toISOString();
    const labId = input.labId.toLowerCase();
    const reviewId = input.reviewId.toLowerCase();
    const actorId = input.actorId.toLowerCase();

    return this.runInTransaction(() => {
      const existing = this.db
        .prepare(
          `SELECT q.status, q.ta_verdict, l.published_at
           FROM review_queue q JOIN labs l ON l.lab_id = q.lab_id
           WHERE q.review_id = ? AND q.lab_id = ?`
        )
        .get(reviewId, labId);
      if (!existing) {
        return 'not-found';
      }
      if (existing['status'] === 'reviewed' && optStr(existing['published_at']) !== null) {
        return 'final';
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

      return 'recorded';
    });
  }

  /**
   * Tops the lab's sample of pass verdicts up to ceil(rate × all pass verdicts), drawing uniformly
   * among the passes not queued yet, and queues them as pending `sampled_pass` items. Candidates
   * are listed in submission order, so a seeded draw is reproducible. Returns how many were added.
   */
  private topUpPassSample(labId: string, sample: PassSampleOptions): number {
    const passes = this.db
      .prepare(
        `SELECT cv.submission_id, cv.constraint_id,
                EXISTS (SELECT 1 FROM review_queue rq
                         WHERE rq.submission_id = cv.submission_id
                           AND rq.constraint_id = cv.constraint_id) AS queued
           FROM constraint_verdicts cv
           JOIN counted_submissions c ON c.submission_id = cv.submission_id
           JOIN submissions s ON s.submission_id = cv.submission_id
          WHERE s.lab_id = ? AND cv.verdict = 'pass'
          ORDER BY s.submitted_at, s.rowid, cv.constraint_id`
      )
      .all(labId);
    const alreadySampledRow = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt
           FROM review_queue q JOIN counted_submissions c ON c.submission_id = q.submission_id
          WHERE q.lab_id = ? AND q.reason = 'sampled_pass'`
      )
      .get(labId);
    const alreadySampled = alreadySampledRow ? reqNum(alreadySampledRow['cnt'], 'cnt') : 0;
    const missing = sampleSize(passes.length, sample.rate) - alreadySampled;
    if (missing <= 0) return 0;

    const candidates = passes
      .filter((row) => reqNum(row['queued'], 'queued') === 0)
      .map((row) => ({
        submissionId: reqStr(row['submission_id'], 'submission_id'),
        constraintId: reqStr(row['constraint_id'], 'constraint_id')
      }));
    const drawn = pickRandomSample(candidates, missing, sample.random);
    const now = new Date().toISOString();
    const insert = this.db.prepare(
      `INSERT INTO review_queue (
         review_id, lab_id, submission_id, constraint_id, reason,
         status, ta_verdict, ta_evidence_json, ta_note, reviewed_by, reviewed_at, queued_at
       ) VALUES (?, ?, ?, ?, 'sampled_pass', 'pending', NULL, NULL, NULL, NULL, NULL, ?)`
    );
    for (const pick of drawn) {
      insert.run(randomUUID().toLowerCase(), labId, pick.submissionId, pick.constraintId, now);
    }
    return drawn.length;
  }

  publishLab(
    labId: string,
    actorId: string,
    sample: PassSampleOptions = { rate: DEFAULT_PASS_SAMPLE_RATE, random: Math.random }
  ): PublishLabOutcome {
    const normalizedLabId = labId.toLowerCase();
    const normalizedActorId = actorId.toLowerCase();

    return this.runInTransaction(() => {
      const row = this.db
        .prepare(`SELECT published_at, deadline FROM labs WHERE lab_id = ?`)
        .get(normalizedLabId);
      if (!row) {
        throw new Error(`Lab '${normalizedLabId}' does not exist`);
      }

      const existingPublishedAt = optStr(row['published_at']);
      if (existingPublishedAt !== null) {
        return { ok: true as const, publishedAt: existingPublishedAt };
      }

      // FAQ-12: the class can still submit. A lab without a deadline closes when it is published.
      const deadline = optStr(row['deadline']);
      if (deadline !== null && Date.now() <= Date.parse(deadline)) {
        return { ok: false as const, blockedBy: 'deadline' as const, deadline };
      }
      // FAQ-03: a submission received in time still counts, however long the judge queue is.
      const judgingRow = this.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM counted_submissions
            WHERE lab_id = ? AND status IN ('queued', 'judging')`
        )
        .get(normalizedLabId);
      const judging = judgingRow ? reqNum(judgingRow['cnt'], 'cnt') : 0;
      if (judging > 0) {
        return { ok: false as const, blockedBy: 'judging' as const, count: judging };
      }

      // The human gate: draw the random pass sample first, then refuse while anything is pending.
      const sampledNow = this.topUpPassSample(normalizedLabId, sample);
      const count = this.countPendingReviewItems(normalizedLabId);
      if (count > 0) {
        return { ok: false as const, blockedBy: 'reviews' as const, count, sampledNow };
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

  /** Opens an appeal, or returns undefined when this deduction already has one. */
  openAppeal(input: OpenAppealInput): AppealRecord | undefined {
    const appealId = randomUUID().toLowerCase();
    const now = new Date().toISOString();
    const opened = this.runInTransaction(() => {
      const inserted = this.db
        .prepare(
          `INSERT INTO appeals (
             appeal_id, lab_id, submission_id, constraint_id, student_id, message, status, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, 'open', ?)
           ON CONFLICT (submission_id, constraint_id) DO NOTHING`
        )
        .run(
          appealId,
          input.labId,
          input.submissionId,
          input.constraintId,
          input.studentId,
          input.message,
          now
        );
      if (Number(inserted.changes) !== 1) {
        return false;
      }
      this.insertAppealEvent(appealId, 'opened', input.studentId, input.message, now);
      return true;
    });
    return opened ? this.getAppealById(appealId) : undefined;
  }

  /**
   * Changes an appeal's status and records who, when and why, in one transaction. Returns
   * undefined, and changes nothing, when the appeal is not in the status the action starts from.
   */
  changeAppeal(input: ChangeAppealInput): AppealRecord | undefined {
    const { from, to } = APPEAL_TRANSITIONS[input.action];
    const appealId = input.appealId.toLowerCase();
    const changed = this.runInTransaction(() => {
      const updated = this.db
        .prepare(`UPDATE appeals SET status = ? WHERE appeal_id = ? AND status = ?`)
        .run(to, appealId, from);
      if (Number(updated.changes) !== 1) {
        return false;
      }
      this.insertAppealEvent(
        appealId,
        input.action,
        input.actorId,
        input.reason,
        new Date().toISOString()
      );
      return true;
    });
    return changed ? this.getAppealById(appealId) : undefined;
  }

  getAppealById(appealId: string): AppealRecord | undefined {
    return this.selectAppeals('a.appeal_id = ?', appealId.toLowerCase())[0];
  }

  listAppealsByLab(labId: string): readonly AppealRecord[] {
    return this.selectAppeals('a.lab_id = ?', labId.toLowerCase());
  }

  private insertAppealEvent(
    appealId: string,
    action: AppealAction,
    actorId: string,
    reason: string,
    createdAt: string
  ): void {
    this.db
      .prepare(
        `INSERT INTO appeal_events (appeal_id, action, actor_id, reason, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(appealId, action, actorId.toLowerCase(), reason, createdAt);
  }

  private selectAppeals(
    where: 'a.appeal_id = ?' | 'a.lab_id = ?',
    id: string
  ): readonly AppealRecord[] {
    const eventRows = this.db
      .prepare(
        `SELECT e.appeal_id, e.action, u.display_name, e.reason, e.created_at
           FROM appeal_events e
           JOIN appeals a ON a.appeal_id = e.appeal_id
           JOIN users u ON u.user_id = e.actor_id
          WHERE ${where}
          ORDER BY e.event_seq ASC`
      )
      .all(id);
    const eventsByAppeal = new Map<string, AppealEventRecord[]>();
    for (const row of eventRows) {
      const appealId = reqStr(row['appeal_id'], 'appeal_id');
      const events = eventsByAppeal.get(appealId) ?? [];
      events.push({
        action: reqStr(row['action'], 'action') as AppealAction,
        actorName: reqStr(row['display_name'], 'display_name'),
        reason: reqStr(row['reason'], 'reason'),
        createdAt: reqStr(row['created_at'], 'created_at')
      });
      eventsByAppeal.set(appealId, events);
    }

    const rows = this.db
      .prepare(
        `SELECT a.appeal_id, a.lab_id, a.submission_id, a.constraint_id, a.student_id,
                a.message, a.status, a.created_at
           FROM appeals a
          WHERE ${where}
          ORDER BY a.created_at ASC, a.appeal_id ASC`
      )
      .all(id);
    return rows.map((row) => {
      const appealId = reqStr(row['appeal_id'], 'appeal_id');
      return {
        appealId,
        labId: reqStr(row['lab_id'], 'lab_id'),
        submissionId: reqStr(row['submission_id'], 'submission_id'),
        constraintId: reqStr(row['constraint_id'], 'constraint_id'),
        studentId: reqStr(row['student_id'], 'student_id'),
        message: reqStr(row['message'], 'message'),
        status: reqStr(row['status'], 'status') as AppealStatus,
        createdAt: reqStr(row['created_at'], 'created_at'),
        events: eventsByAppeal.get(appealId) ?? []
      };
    });
  }
}
