#!/usr/bin/env node
// LeeTKOB checker command: one dataset folder in, one prediction file (JSONL) out.
//
//   node dist/cli/checker.js --data <dataset> [--out <file>|-] [--call-log <file>]
//                            [--concurrency <n>] [--timeout-ms <ms>]
//
// MODEL_OFF=1: hard rules only, every semantic constraint is written as unsure, and no network
// connection is opened (no model client is even constructed). Otherwise GEMINI_API_KEY is read
// from the host environment. Progress and the summary go to stderr; predictions go to --out.

import { createWriteStream, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import type { ConstraintCheckerResult } from '../contracts.js';
import { readDataset } from '../checker/dataset.js';
import { createGeminiClient, GEMINI_25_FLASH_PRICING } from '../checker/gemini-client.js';
import type { ModelClient } from '../checker/guarded-call.js';
import { createConstraintChecker, DEFAULT_MODEL_TIMEOUT_MS } from '../checker/pipeline.js';

function numberEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a number >= 0`);
  return value;
}

function buildClient(modelOff: boolean): ModelClient | null {
  if (modelOff) return null;
  const apiKey = process.env['GEMINI_API_KEY'] ?? '';
  if (apiKey.trim() === '') {
    throw new Error(
      'GEMINI_API_KEY is not set. Set it, or run with MODEL_OFF=1 (hard rules only).'
    );
  }
  const baseUrl = process.env['GEMINI_BASE_URL'];
  const thinking = process.env['GEMINI_THINKING_BUDGET'];
  return createGeminiClient({
    apiKey,
    model: process.env['GEMINI_MODEL']?.trim() || 'gemini-2.5-flash',
    ...(baseUrl !== undefined && baseUrl.trim() !== '' ? { baseUrl } : {}),
    thinkingBudget: thinking !== undefined && thinking.trim() !== '' ? Number(thinking) : 1024,
    pricing: {
      inputPerMTok: numberEnv('GEMINI_INPUT_USD_PER_MTOK', GEMINI_25_FLASH_PRICING.inputPerMTok),
      outputPerMTok: numberEnv('GEMINI_OUTPUT_USD_PER_MTOK', GEMINI_25_FLASH_PRICING.outputPerMTok)
    }
  });
}

interface Task {
  readonly problemId: string;
  readonly solutionId: string;
  readonly run: (currentLabCostUsd: number) => Promise<ConstraintCheckerResult>;
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      data: { type: 'string' },
      out: { type: 'string', default: '-' },
      'call-log': { type: 'string' },
      concurrency: { type: 'string', default: '1' },
      'timeout-ms': { type: 'string', default: String(DEFAULT_MODEL_TIMEOUT_MS) }
    },
    strict: true
  });
  if (values.data === undefined) {
    process.stderr.write(
      'usage: checker --data <dataset> [--out <file>|-] [--call-log <file>] [--concurrency <n>]\n'
    );
    return 2;
  }

  const modelOff = process.env['MODEL_OFF'] === '1';
  const labCostCapUsd = numberEnv('LAB_COST_CAP_USD', 1);
  const concurrency = Math.max(1, Number(values.concurrency) || 1);
  const timeoutMs = Math.max(1, Number(values['timeout-ms']) || DEFAULT_MODEL_TIMEOUT_MS);

  const problems = readDataset(values.data);
  const client = buildClient(modelOff);
  const check = await createConstraintChecker({ client, timeoutMs });
  process.stderr.write(
    `checker: ${String(problems.length)} problems, model ${client ? client.model : 'OFF'}\n`
  );

  const tasks: Task[] = problems.flatMap((p) =>
    p.solutions.map((s) => ({
      problemId: p.id,
      solutionId: s.id,
      run: (currentLabCostUsd: number) =>
        check({
          submissionId: s.id,
          labId: p.id,
          statement: p.statement,
          sourceCode: s.source,
          constraints: p.constraints,
          labCostCapUsd,
          currentLabCostUsd,
          modelOff
        })
    }))
  );

  const labCost = new Map<string, number>();
  const results: (ConstraintCheckerResult | undefined)[] = new Array<
    ConstraintCheckerResult | undefined
  >(tasks.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < tasks.length) {
      const index = next;
      next += 1;
      const task = tasks[index];
      if (!task) continue;
      const result = await task.run(labCost.get(task.problemId) ?? 0);
      labCost.set(task.problemId, (labCost.get(task.problemId) ?? 0) + result.totalCostUsd);
      results[index] = result;
      process.stderr.write(`  ${task.solutionId}\n`);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));

  const predictionLines: string[] = [];
  const logLines: string[] = [];
  const decidedBy = { hard_rule: 0, model: 0, limit: 0 };
  let totalCost = 0;
  tasks.forEach((task, i) => {
    const result = results[i];
    if (!result) throw new Error(`no result for ${task.solutionId}`);
    totalCost += result.totalCostUsd;
    for (const v of result.verdicts) {
      decidedBy[v.decidedBy] += 1;
      predictionLines.push(
        JSON.stringify({
          solution: task.solutionId,
          constraint: v.constraintId,
          verdict: v.verdict,
          evidence: v.evidence.map((e) => ({ line: e.line, text: e.text }))
        })
      );
    }
    const hardRuleDecided = result.verdicts
      .filter((v) => v.decidedBy === 'hard_rule')
      .map((v) => v.constraintId);
    if (result.callLogs.length === 0) {
      logLines.push(
        JSON.stringify({ solution: task.solutionId, hardRuleDecided, modelCalled: false })
      );
    }
    for (const log of result.callLogs) {
      logLines.push(JSON.stringify({ ...log, hardRuleDecided, modelCalled: true }));
    }
  });

  const predictions = predictionLines.join('\n') + '\n';
  if (values.out === '-') {
    process.stdout.write(predictions);
  } else {
    mkdirSync(dirname(values.out), { recursive: true });
    writeFileSync(values.out, predictions);
  }
  if (values['call-log'] !== undefined) {
    mkdirSync(dirname(values['call-log']), { recursive: true });
    const stream = createWriteStream(values['call-log']);
    stream.end(logLines.join('\n') + '\n');
  }
  process.stderr.write(
    `checker: ${String(predictionLines.length)} predictions ` +
      `(hard_rule ${String(decidedBy.hard_rule)}, model ${String(decidedBy.model)}, ` +
      `limit ${String(decidedBy.limit)}), model cost $${totalCost.toFixed(6)}\n`
  );
  return 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`checker: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  }
);
