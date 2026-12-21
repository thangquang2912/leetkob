import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { createConstraintChecker } from '../src/checker/pipeline.js';
import type { ModelClient } from '../src/checker/guarded-call.js';
import type { SandboxJudgeFn } from '../src/contracts.js';
import { SqliteStore } from '../src/db/sqlite-store.js';
import { createServiceLogger, safeErrorInfo } from '../src/observability/logger.js';
import { processNextJob } from '../src/queue/worker-loop.js';

function createMemoryLogStream(): { stream: Writable; lines: string[] } {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      for (const line of chunk.toString('utf8').split('\n')) {
        if (line.trim() !== '') {
          lines.push(line);
        }
      }
      callback();
    }
  });
  return { stream, lines };
}

describe('Observability structured logging and secret redaction', () => {
  let tempDir: string;
  let store: SqliteStore;
  let studentId: string;
  let labId: string;

  const fakeApiKey = 'AIzaFAKE_SECRET_KEY_12345';
  const fakeUsername = 'secret-student-xyz';
  const fakeSourceCode =
    '#include <iostream>\nint main() { std::cout << "UNIQUE_CODE_TOKEN_99"; return 0; }\n';
  const fakeStatement = 'SECRET_PROMPT_SENTINEL solve the problem cleanly.';

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'leetkob-obs-log-'));
    store = new SqliteStore(join(tempDir, 'leetkob.db'));

    const ta = store.createUser({
      username: 'ta-obs',
      passwordHash: 'hash',
      role: 'ta',
      displayName: 'TA Obs'
    });
    const student = store.createUser({
      username: fakeUsername,
      passwordHash: 'super-secret-password-hash',
      role: 'student',
      displayName: 'Hidden Name'
    });
    studentId = student.userId;

    const cls = store.createClass({ name: 'OBS-A' });
    store.addClassMember(cls.classId, ta.userId, 'ta');
    store.addClassMember(cls.classId, studentId, 'student');

    const lab = store.createLab({
      classId: cls.classId,
      title: 'Obs Lab',
      statement: fakeStatement,
      createdBy: ta.userId,
      tests: [{ testIndex: 1, input: '', expectedOutput: 'UNIQUE_CODE_TOKEN_99' }],
      constraints: [
        { id: 'C1', text: 'Do not call `std::sort`.', deduction: 2 },
        { id: 'C2', text: 'Keep the solution easy to read.', deduction: 3 }
      ]
    });
    labId = lab.labId;
  });

  afterEach(() => {
    store.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('never logs API key, username, authorization header, source code, or prompt on provider error', async () => {
    const { stream, lines } = createMemoryLogStream();
    const logger = createServiceLogger('leetkob-worker', stream);

    const failingClient: ModelClient = {
      model: 'gemini-3.1-flash-lite',
      call: vi
        .fn()
        .mockRejectedValue(
          new Error(
            `Gemini HTTP 500: key=${fakeApiKey} Bearer ${fakeApiKey} user=${fakeUsername} code=${fakeSourceCode} prompt=${fakeStatement}`
          )
        )
    };

    const checkConstraints = await createConstraintChecker({
      client: failingClient,
      timeoutMs: 5000,
      logger
    });

    const judgeCpp = vi.fn<SandboxJudgeFn>().mockResolvedValue({
      verdict: 'AC',
      testResults: [{ testIndex: 1, verdict: 'AC', timeMs: 5 }]
    });

    const enqueued = store.createSubmissionAndEnqueueJob({
      labId,
      studentId,
      sourceCode: fakeSourceCode
    });

    const processed = await processNextJob({
      store,
      judgeCpp,
      checkConstraints,
      logger
    });
    expect(processed).toBe(true);
    expect(lines.length).toBeGreaterThanOrEqual(4);

    const allLogsText = lines.join('\n');
    expect(allLogsText).not.toContain(fakeApiKey);
    expect(allLogsText).not.toContain('AIza');
    expect(allLogsText).not.toContain('Bearer');
    expect(allLogsText).not.toContain(fakeUsername);
    expect(allLogsText).not.toContain('#include');
    expect(allLogsText).not.toContain('UNIQUE_CODE_TOKEN_99');
    expect(allLogsText).not.toContain('SECRET_PROMPT_SENTINEL');

    const parsed = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    for (const entry of parsed) {
      expect(typeof entry['level']).toBe('string');
      expect(typeof entry['time']).toBe('string');
      expect(entry['service']).toBe('leetkob-worker');
      expect(typeof entry['msg']).toBe('string');
      expect(entry['submissionId']).toBe(enqueued.submissionId);
      expect(entry['labId']).toBe(labId);
    }

    const messages = parsed.map((e) => e['msg']);
    expect(messages).toContain('job claimed');
    expect(messages).toContain('sandbox judge completed');
    expect(messages).toContain('hard rules completed');
    expect(messages).toContain('model call failed');
    expect(messages).toContain('verdict saved');

    const modelFailedEntry = parsed.find((e) => e['msg'] === 'model call failed');
    expect(modelFailedEntry?.['errorType']).toBe('model_error');
    expect(modelFailedEntry?.['httpStatus']).toBe(500);
  });

  it('logs submissionId on request completed for submission routes and ignores non-UUID params', async () => {
    const { stream, lines } = createMemoryLogStream();
    const token = 'obs-student-session-token';
    store.createSession(studentId, token);

    const app = buildApp({
      store,
      verifyToken: (t) => store.getPrincipalByToken(t),
      logger: createServiceLogger('leetkob-api', stream)
    });

    const createRes = await app.inject({
      method: 'POST',
      url: `/labs/${labId}/submissions`,
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json'
      },
      payload: { sourceCode: fakeSourceCode }
    });
    expect(createRes.statusCode).toBe(202);
    const { submissionId } = createRes.json<{ submissionId: string }>();

    const getRes = await app.inject({
      method: 'GET',
      url: `/submissions/${submissionId}`,
      headers: { authorization: `Bearer ${token}` }
    });
    expect(getRes.statusCode).toBe(200);

    const appealRes = await app.inject({
      method: 'POST',
      url: `/submissions/${submissionId}/appeals`,
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json'
      },
      payload: { constraintId: 'C1', message: 'Check before publish' }
    });
    expect(appealRes.statusCode).toBe(409);

    const badParamRes = await app.inject({
      method: 'GET',
      url: `/submissions/not-a-uuid-${fakeApiKey}`,
      headers: { authorization: `Bearer ${token}` }
    });
    expect(badParamRes.statusCode).toBe(400);

    await app.close();

    const allLogsText = lines.join('\n');
    expect(allLogsText).not.toContain(fakeApiKey);
    expect(allLogsText).not.toContain(token);
    expect(allLogsText).not.toContain('#include');

    const completed = lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((entry) => entry['msg'] === 'request completed');

    expect(completed).toHaveLength(4);
    expect(completed[0]?.['submissionId']).toBe(submissionId);
    expect(completed[1]?.['submissionId']).toBe(submissionId);
    expect(completed[2]?.['submissionId']).toBe(submissionId);
    expect(completed[3]?.['submissionId']).toBeUndefined();
  });

  it('redacts sensitive fields and strips raw error messages in safeErrorInfo', () => {
    const { stream, lines } = createMemoryLogStream();
    const logger = createServiceLogger('leetkob-api', stream);

    logger.info(
      {
        authorization: `Bearer ${fakeApiKey}`,
        password: 'my-plain-password',
        sourceCode: fakeSourceCode,
        prompt: fakeStatement,
        username: fakeUsername,
        apiKey: fakeApiKey
      },
      'sanitized check'
    );

    const raw = lines.join('\n');
    expect(raw).not.toContain(fakeApiKey);
    expect(raw).not.toContain('my-plain-password');
    expect(raw).not.toContain('#include');
    expect(raw).not.toContain(fakeStatement);
    expect(raw).not.toContain(fakeUsername);

    const info = safeErrorInfo(new Error(`Gemini HTTP 429: leaked ${fakeApiKey}`));
    expect(info).toEqual({ errorType: 'Error', httpStatus: 429 });
    expect(safeErrorInfo('plain string secret')).toEqual({ errorType: 'string' });
  });
});
