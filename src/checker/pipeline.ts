// The constraint checker used by both the worker and the CLI.
//   1. Ban-list constraints go to the syntax-aware hard rules. A decided constraint is final and
//      is never sent to the model (the call log's constraintsSent shows it).
//   2. The remaining constraints are judged by the model in ONE guarded call per submission, on
//      the stripped code. With the model off (MODEL_OFF=1 or no client) they become unsure and no
//      network connection is opened.
// The checker returns verdicts only. It never decides a deduction or publishes anything.

import type {
  ConstraintCheckerFn,
  ConstraintCheckerRequest,
  ConstraintCheckerResult,
  ConstraintVerdictResult,
  LabConstraintSpec
} from '../contracts.js';
import { guardedJudge, type ModelClient } from './guarded-call.js';
import { createHardRuleEngine, type HardRuleEngine } from './hard-rules.js';
import { buildPrompt } from './prompt.js';
import { createCodeStripper, type CodeStripper } from './strip.js';

export interface ConstraintCheckerOptions {
  /** null or undefined: model off. */
  readonly client?: ModelClient | null;
  readonly timeoutMs?: number;
}

export const DEFAULT_MODEL_TIMEOUT_MS = 60_000;

interface Engines {
  readonly hardRules: HardRuleEngine;
  readonly stripper: CodeStripper;
}

export async function runConstraintCheck(
  engines: Engines,
  client: ModelClient | null,
  timeoutMs: number,
  request: ConstraintCheckerRequest
): Promise<ConstraintCheckerResult> {
  const decided = new Map<string, ConstraintVerdictResult>();
  const forModel: LabConstraintSpec[] = [];

  for (const c of request.constraints) {
    const decision = engines.hardRules.check(request.sourceCode, c.text);
    if (decision.decided) {
      decided.set(c.id, {
        constraintId: c.id,
        verdict: decision.verdict,
        evidence: decision.evidence,
        decidedBy: 'hard_rule',
        reason:
          decision.verdict === 'violation'
            ? 'banned name used in code (syntax-aware hard rule)'
            : 'no banned name used in code (syntax-aware hard rule)'
      });
    } else {
      forModel.push(c);
    }
  }

  let callLogs: ConstraintCheckerResult['callLogs'] = [];
  let totalCostUsd = 0;
  if (forModel.length > 0) {
    if (request.modelOff === true || client === null) {
      for (const c of forModel) {
        decided.set(c.id, {
          constraintId: c.id,
          verdict: 'unsure',
          evidence: [],
          decidedBy: 'limit',
          unsureReason: 'model_off',
          reason: 'model switched off: semantic constraint left for the TA'
        });
      }
    } else {
      const originalLines = request.sourceCode.replace(/\r\n?/g, '\n').split('\n');
      const strippedLines = engines.stripper.strip(request.sourceCode).split('\n');
      const prompt = buildPrompt(request.statement, forModel, strippedLines);
      const out = await guardedJudge({
        client,
        solution: request.submissionId,
        system: prompt.system,
        user: prompt.user,
        constraintIds: forModel.map((c) => c.id),
        strippedLines,
        originalLines,
        timeoutMs,
        ...(request.labCostCapUsd !== undefined ? { labCostCapUsd: request.labCostCapUsd } : {}),
        ...(request.currentLabCostUsd !== undefined
          ? { currentLabCostUsd: request.currentLabCostUsd }
          : {})
      });
      for (const v of out.verdicts) decided.set(v.constraintId, v);
      callLogs = out.callLog ? [out.callLog] : [];
      totalCostUsd = out.costUsd;
    }
  }

  const verdicts = request.constraints.map((c) => {
    const v = decided.get(c.id);
    if (!v) throw new Error(`constraint ${c.id} left without a verdict`);
    return v;
  });
  return { verdicts, callLogs, totalCostUsd };
}

export async function createConstraintChecker(
  options: ConstraintCheckerOptions = {}
): Promise<ConstraintCheckerFn> {
  const [hardRules, stripper] = await Promise.all([createHardRuleEngine(), createCodeStripper()]);
  const client = options.client ?? null;
  const timeoutMs = options.timeoutMs ?? DEFAULT_MODEL_TIMEOUT_MS;
  return (request) => runConstraintCheck({ hardRules, stripper }, client, timeoutMs, request);
}
