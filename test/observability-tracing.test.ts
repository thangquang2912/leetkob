import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import {
  InMemorySpanExporter,
  NodeTracerProvider,
  SimpleSpanProcessor
} from '@opentelemetry/sdk-trace-node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { createConstraintChecker } from '../src/checker/pipeline.js';
import type { ModelClient } from '../src/checker/guarded-call.js';
import type { SandboxJudgeFn } from '../src/contracts.js';
import { SqliteStore } from '../src/db/sqlite-store.js';
import { createServiceLogger } from '../src/observability/logger.js';
import { processNextJob } from '../src/queue/worker-loop.js';
import { Writable } from 'node:stream';

function noopStream(): Writable {
  return new Writable({
    write(_chunk, _encoding, callback) {
      callback();
    }
  });
}

describe('Observability trace propagation across SQLite queue', () => {
  let exporter: InMemorySpanExporter;
  let provider: NodeTracerProvider;
  let tempDir: string;
  let store: SqliteStore;
  let labId: string;
  const studentToken = 'trace-test-student-token';

  beforeAll(() => {
    exporter = new InMemorySpanExporter();
    provider = new NodeTracerProvider({
      spanProcessors: [new SimpleSpanProcessor(exporter)]
    });
    provider.register({
      contextManager: new AsyncLocalStorageContextManager().enable(),
      propagator: new W3CTraceContextPropagator()
    });
  });

  afterAll(async () => {
    await provider.shutdown();
    trace.disable();
  });

  beforeEach(() => {
    exporter.reset();
    tempDir = mkdtempSync(join(tmpdir(), 'leetkob-obs-trace-'));
    store = new SqliteStore(join(tempDir, 'leetkob.db'));

    const ta = store.createUser({
      username: 'ta-trace',
      passwordHash: 'hash',
      role: 'ta',
      displayName: 'TA Trace'
    });
    const student = store.createUser({
      username: 'student-trace',
      passwordHash: 'hash',
      role: 'student',
      displayName: 'Student Trace'
    });
    const cls = store.createClass({ name: 'TRACE-A' });
    store.addClassMember(cls.classId, ta.userId, 'ta');
    store.addClassMember(cls.classId, student.userId, 'student');

    const lab = store.createLab({
      classId: cls.classId,
      title: 'Trace Lab',
      statement: 'Return 0 cleanly.',
      createdBy: ta.userId,
      tests: [{ testIndex: 1, input: '', expectedOutput: '' }],
      constraints: [
        { id: 'C1', text: 'Do not call `std::sort`.', deduction: 2 },
        { id: 'C2', text: 'Keep code clear and readable.', deduction: 3 }
      ]
    });
    labId = lab.labId;

    store.createSession(student.userId, studentToken);
  });

  afterEach(() => {
    store.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('connects API HTTP span and all worker spans under one traceId', async () => {
    const app = buildApp({
      store,
      verifyToken: (token) => store.getPrincipalByToken(token),
      logger: createServiceLogger('leetkob-api', noopStream())
    });

    const response = await app.inject({
      method: 'POST',
      url: `/labs/${labId}/submissions`,
      headers: {
        authorization: `Bearer ${studentToken}`,
        'content-type': 'application/json'
      },
      payload: {
        sourceCode: 'int main() { return 0; }\n'
      }
    });
    expect(response.statusCode).toBe(202);
    const body = response.json<{ submissionId: string; jobId: string }>();

    const traceparent = store.getJobTraceparent(body.jobId);
    expect(traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/);

    const fakeModelClient: ModelClient = {
      model: 'gemini-3.1-flash-lite',
      call: vi.fn().mockResolvedValue({
        text: JSON.stringify({
          verdicts: [
            {
              constraint: 'C2',
              verdict: 'pass',
              evidence: [],
              reason: 'Clear and concise.'
            }
          ]
        }),
        providerRequestId: 'req-trace-1',
        model: 'gemini-3.1-flash-lite',
        promptTokens: 120,
        outputTokens: 35,
        costUsd: 0.000083
      })
    };

    const checkConstraints = await createConstraintChecker({
      client: fakeModelClient,
      timeoutMs: 5000,
      logger: createServiceLogger('leetkob-worker', noopStream())
    });

    const judgeCpp = vi.fn<SandboxJudgeFn>().mockResolvedValue({
      verdict: 'AC',
      testResults: [{ testIndex: 1, verdict: 'AC', timeMs: 7 }]
    });

    const processed = await processNextJob({
      store,
      judgeCpp,
      checkConstraints,
      logger: createServiceLogger('leetkob-worker', noopStream())
    });
    expect(processed).toBe(true);

    await app.close();

    const spans = exporter.getFinishedSpans();
    const byName = new Map(spans.map((s) => [s.name, s]));

    const requiredNames = [
      'HTTP POST /labs/:labId/submissions',
      'queue.wait',
      'sandbox.judge',
      'hard_rules',
      'model.call',
      'db.save_verdict'
    ];
    for (const name of requiredNames) {
      const span = byName.get(name);
      expect(span, `missing span ${name}`).toBeDefined();
      expect(span?.attributes['submission.id']).toBe(body.submissionId);
    }

    const expectedTraceId = byName.get('HTTP POST /labs/:labId/submissions')?.spanContext().traceId;
    expect(expectedTraceId).toMatch(/^[0-9a-f]{32}$/);

    for (const name of requiredNames) {
      expect(byName.get(name)?.spanContext().traceId).toBe(expectedTraceId);
    }

    const modelSpan = byName.get('model.call');
    expect(modelSpan?.attributes['gen_ai.request.model']).toBe('gemini-3.1-flash-lite');
    expect(modelSpan?.attributes['gen_ai.usage.input_tokens']).toBe(120);
    expect(modelSpan?.attributes['gen_ai.usage.output_tokens']).toBe(35);
    expect(modelSpan?.attributes['leetkob.model.cost_usd']).toBe(0.000083);
    expect(modelSpan?.attributes['leetkob.model.outcome']).toBe('ok');
  });
});
