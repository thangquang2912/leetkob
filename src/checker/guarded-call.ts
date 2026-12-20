// The limits around every model call. Whatever the provider does, each semantic constraint ends
// as pass / violation / unsure with evidence that exists in the submitted code:
//   - the lab's cost cap is reached         -> unsure (cost_cap), no call is made
//   - no answer within the time limit       -> unsure (timeout), the request is aborted
//   - provider error or output off-schema   -> unsure (schema_invalid)
//   - evidence missing or not in the code   -> unsure (evidence_mismatch)
// Evidence is checked against the stripped code the model saw and reported with the ORIGINAL line.

import { SpanStatusCode } from '@opentelemetry/api';
import type {
  ConstraintVerdictResult,
  EvidenceLine,
  LlmCallLogRecord,
  UnsureReason
} from '../contracts.js';
import { safeErrorInfo } from '../observability/logger.js';
import type { AppMetrics, ModelCallOutcome } from '../observability/metrics.js';
import { getTracer } from '../observability/telemetry.js';
import { parseModelText, validateModelOutput, type ModelVerdict } from './schema.js';

export interface ModelCallRequest {
  readonly system: string;
  readonly user: string;
  readonly signal: AbortSignal;
}

export interface ModelCallResponse {
  readonly text: string;
  readonly providerRequestId: string | null;
  readonly model: string;
  readonly promptTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number;
}

export interface ModelClient {
  readonly model: string;
  call(request: ModelCallRequest): Promise<ModelCallResponse>;
}

export interface GuardedJudgeInput {
  readonly client: ModelClient;
  /** Opaque label for the call log (a submission id or a dataset solution id). */
  readonly solution: string;
  readonly system: string;
  readonly user: string;
  readonly constraintIds: readonly string[];
  readonly strippedLines: readonly string[];
  readonly originalLines: readonly string[];
  readonly timeoutMs: number;
  readonly labCostCapUsd?: number;
  readonly currentLabCostUsd?: number;
  readonly metrics?: AppMetrics;
}

export interface GuardedJudgeOutput {
  readonly verdicts: readonly ConstraintVerdictResult[];
  /** null when no request was sent (cost cap). */
  readonly callLog: LlmCallLogRecord | null;
  readonly costUsd: number;
}

function unsure(
  constraintId: string,
  unsureReason: UnsureReason,
  reason: string
): ConstraintVerdictResult {
  return {
    constraintId,
    verdict: 'unsure',
    evidence: [],
    decidedBy: 'limit',
    unsureReason,
    reason
  };
}

function allUnsure(
  ids: readonly string[],
  unsureReason: UnsureReason,
  reason: string
): ConstraintVerdictResult[] {
  return ids.map((id) => unsure(id, unsureReason, reason));
}

// Evidence must match the code exactly. Only leading and trailing whitespace is ignored, as in
// eval.mjs; nothing inside the line is normalised.
const exact = (s: string): string => s.trim();
// A model that JSON-decodes C++ `'\n'` hands back a real newline character. Re-encoding those two
// control characters restores the literal source text; it never makes a different line match.
const reencodeControlChars = (s: string): string =>
  exact(s.replace(/\r/g, '\\r').replace(/\n/g, '\\n'));

/**
 * Guardrail 2. Each entry is checked against the stripped line the model saw (so a line that only
 * held a comment is empty and can never match) and is reported with the ORIGINAL line text.
 */
function checkEvidence(
  verdict: ModelVerdict,
  strippedLines: readonly string[],
  originalLines: readonly string[]
): EvidenceLine[] | undefined {
  if (verdict.evidence.length === 0) return undefined;
  const mapped: EvidenceLine[] = [];
  for (const ev of verdict.evidence) {
    const seen = strippedLines[ev.line - 1];
    const original = originalLines[ev.line - 1];
    if (seen === undefined || original === undefined) return undefined;
    const seenText = exact(seen);
    if (seenText === '') return undefined;
    if (seenText !== exact(ev.text) && seenText !== reencodeControlChars(ev.text)) {
      return undefined;
    }
    if (!mapped.some((m) => m.line === ev.line)) mapped.push({ line: ev.line, text: original });
  }
  return mapped;
}

function toResult(
  id: string,
  verdict: ModelVerdict | undefined,
  input: GuardedJudgeInput
): ConstraintVerdictResult {
  if (!verdict) return unsure(id, 'schema_invalid', 'the model did not answer this constraint');
  const reasonPart = verdict.reason !== undefined ? { reason: verdict.reason } : {};
  if (verdict.verdict === 'unsure') {
    return {
      constraintId: id,
      verdict: 'unsure',
      evidence: [],
      decidedBy: 'model',
      unsureReason: 'model_unsure',
      ...reasonPart
    };
  }
  if (verdict.verdict === 'pass') {
    return { constraintId: id, verdict: 'pass', evidence: [], decidedBy: 'model', ...reasonPart };
  }
  const evidence = checkEvidence(verdict, input.strippedLines, input.originalLines);
  if (!evidence) {
    return unsure(id, 'evidence_mismatch', 'violation evidence does not match the submitted code');
  }
  return { constraintId: id, verdict: 'violation', evidence, decidedBy: 'model', ...reasonPart };
}

const TIMED_OUT = Symbol('timeout');

// Field names a model may use to talk about marks. They are removed before schema validation.
const MARK_FIELD = /^(deductions?|penalt(y|ies)|scores?|marks?|points?|grades?)$/i;

function withoutMarkFields(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !MARK_FIELD.test(key)));
}

/**
 * Guardrail 5. The model never sets a mark: deduction/score/penalty fields at the top level or in a
 * verdict are dropped, so they change nothing, and the deduction the TA set (stored with the lab's
 * constraints) is the only one ever shown. Any other unknown field still fails the schema. A mark
 * instruction inside `reason` is free text shown to the TA, never read by the system.
 */
function dropMarkFields(value: unknown): unknown {
  const top = withoutMarkFields(value);
  if (typeof top !== 'object' || top === null || Array.isArray(top)) return top;
  const record = top as Record<string, unknown>;
  const verdicts = record['verdicts'];
  if (!Array.isArray(verdicts)) return record;
  return { ...record, verdicts: (verdicts as unknown[]).map(withoutMarkFields) };
}

const usd = (value: number): string => `$${value.toFixed(2)}`;

/**
 * Guardrail 4. Once the lab has spent its model budget, no call is made: the constraint becomes
 * unsure (cost_cap) with a reason the TA reads in the review queue, including the amounts.
 */
function costCapReason(input: GuardedJudgeInput): string | undefined {
  if (input.labCostCapUsd === undefined) return undefined;
  const spent = input.currentLabCostUsd ?? 0;
  if (spent < input.labCostCapUsd) return undefined;
  return (
    `Lab model cost cap reached (${usd(spent)} spent, cap ${usd(input.labCostCapUsd)}): ` +
    'the model was not called for this constraint. Review it by hand.'
  );
}

/**
 * Guardrail 3. Runs one model call under a time limit. When the limit is hit the request is
 * aborted and TIMED_OUT is returned — also when the client rejects because of that abort, which a
 * plain client can do before the timer's own promise settles. Other client errors are rethrown.
 */
async function callWithTimeout(
  input: GuardedJudgeInput
): Promise<ModelCallResponse | typeof TIMED_OUT> {
  const controller = new AbortController();
  // An object, not a `let`: the flag is set inside the timer callback, which control-flow
  // analysis cannot see, so a plain boolean reads as "always false" to the linter.
  const state = { timedOut: false };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => {
      state.timedOut = true;
      resolve(TIMED_OUT);
      controller.abort();
    }, input.timeoutMs);
  });
  try {
    return await Promise.race([
      input.client.call({ system: input.system, user: input.user, signal: controller.signal }),
      timeout
    ]);
  } catch (error) {
    if (state.timedOut) return TIMED_OUT;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function guardedJudge(input: GuardedJudgeInput): Promise<GuardedJudgeOutput> {
  const ids = input.constraintIds;
  if (ids.length === 0) return { verdicts: [], callLog: null, costUsd: 0 };

  const tracer = getTracer();
  return tracer.startActiveSpan(
    'model.call',
    {
      attributes: {
        'submission.id': input.solution,
        'gen_ai.request.model': input.client.model
      }
    },
    async (span): Promise<GuardedJudgeOutput> => {
      const recordOutcome = (outcome: ModelCallOutcome, durationMs?: number): void => {
        span.setAttribute('leetkob.model.outcome', outcome);
        if (durationMs !== undefined) {
          input.metrics?.recordModelCall(outcome, input.client.model, durationMs / 1000);
        } else {
          input.metrics?.recordModelCall(outcome, input.client.model);
        }
      };

      try {
        const capReason = costCapReason(input);
        if (capReason !== undefined) {
          recordOutcome('cost_cap');
          return { verdicts: allUnsure(ids, 'cost_cap', capReason), callLog: null, costUsd: 0 };
        }

        const prompt = `${input.system}\n\n${input.user}`;
        const started = Date.now();
        const baseLog = {
          timestamp: new Date(started).toISOString(),
          solution: input.solution,
          constraintsSent: [...ids],
          prompt,
          model: input.client.model
        };

        let response: ModelCallResponse | typeof TIMED_OUT;
        try {
          response = await callWithTimeout(input);
        } catch (error) {
          const latencyMs = Date.now() - started;
          const safeErr = safeErrorInfo(error);
          span.setStatus({ code: SpanStatusCode.ERROR, message: safeErr.errorType });
          span.setAttribute('error.type', safeErr.errorType);
          if (safeErr.httpStatus !== undefined) {
            span.setAttribute('http.response.status_code', safeErr.httpStatus);
          }
          recordOutcome('error', latencyMs);
          const message = error instanceof Error ? error.message : String(error);
          return {
            verdicts: allUnsure(ids, 'schema_invalid', `no valid model output: ${message}`),
            callLog: {
              ...baseLog,
              providerRequestId: null,
              promptTokens: 0,
              outputTokens: 0,
              latencyMs,
              estimatedCostUsd: 0,
              error: message
            },
            costUsd: 0
          };
        }

        if (response === TIMED_OUT) {
          const latencyMs = Date.now() - started;
          span.setStatus({ code: SpanStatusCode.ERROR, message: 'timeout' });
          recordOutcome('timeout', latencyMs);
          return {
            verdicts: allUnsure(
              ids,
              'timeout',
              `no model answer within ${String(input.timeoutMs)} ms`
            ),
            callLog: {
              ...baseLog,
              providerRequestId: null,
              promptTokens: 0,
              outputTokens: 0,
              latencyMs,
              estimatedCostUsd: 0,
              error: 'timeout'
            },
            costUsd: 0
          };
        }

        const latencyMs = Date.now() - started;
        span.setAttribute('gen_ai.response.model', response.model);
        span.setAttribute('gen_ai.usage.input_tokens', response.promptTokens);
        span.setAttribute('gen_ai.usage.output_tokens', response.outputTokens);
        span.setAttribute('leetkob.model.cost_usd', response.costUsd);

        const callLog: LlmCallLogRecord = {
          ...baseLog,
          model: response.model,
          providerRequestId: response.providerRequestId,
          promptTokens: response.promptTokens,
          outputTokens: response.outputTokens,
          latencyMs,
          estimatedCostUsd: response.costUsd,
          rawResponse: response.text
        };

        const parsed = parseModelText(response.text);
        const validated = parsed.ok
          ? validateModelOutput(dropMarkFields(parsed.value), ids)
          : undefined;
        if (!validated?.ok) {
          const why = validated ? validated.error : 'output is not JSON';
          span.setStatus({ code: SpanStatusCode.ERROR, message: 'schema_invalid' });
          recordOutcome('schema_invalid', latencyMs);
          return {
            verdicts: allUnsure(ids, 'schema_invalid', `model output failed the schema: ${why}`),
            callLog: { ...callLog, error: `schema_invalid: ${why}` },
            costUsd: response.costUsd
          };
        }

        recordOutcome('ok', latencyMs);
        const byId = new Map(validated.verdicts.map((v) => [v.constraint, v]));
        return {
          verdicts: ids.map((id) => toResult(id, byId.get(id), input)),
          callLog,
          costUsd: response.costUsd
        };
      } finally {
        span.end();
      }
    }
  );
}
