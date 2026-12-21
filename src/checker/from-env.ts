// Builds the model client and the constraint checker from the host environment, so the CLI and
// the worker read the same settings. The API key is read here, on the host, and handed to the
// client only: it is never passed to the C++ sandbox.

import type { Logger } from 'pino';
import type { ConstraintCheckerFn } from '../contracts.js';
import type { AppMetrics } from '../observability/metrics.js';
import { createGeminiClient, pricingForModel } from './gemini-client.js';
import type { ModelClient } from './guarded-call.js';
import { createConstraintChecker, DEFAULT_MODEL_TIMEOUT_MS } from './pipeline.js';

type Env = Readonly<Record<string, string | undefined>>;

function text(env: Env, name: string): string | undefined {
  const value = env[name]?.trim();
  return value === undefined || value === '' ? undefined : value;
}

function numberOr(env: Env, name: string, fallback: number): number {
  const raw = text(env, name);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a number >= 0`);
  return value;
}

export function isModelOff(env: Env = process.env): boolean {
  return text(env, 'MODEL_OFF') === '1';
}

/** null when the model is off. Throws if the model is on but no key is configured. */
export function createModelClientFromEnv(env: Env = process.env): ModelClient | null {
  if (isModelOff(env)) return null;
  const apiKey = text(env, 'GEMINI_API_KEY');
  if (apiKey === undefined) {
    throw new Error(
      'GEMINI_API_KEY is not set. Set it, or run with MODEL_OFF=1 (hard rules only).'
    );
  }
  const baseUrl = text(env, 'GEMINI_BASE_URL');
  const model = text(env, 'GEMINI_MODEL') ?? 'gemini-3.1-flash-lite';
  const listPrice = pricingForModel(model);
  return createGeminiClient({
    apiKey,
    model,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
    thinkingBudget: numberOr(env, 'GEMINI_THINKING_BUDGET', 1024),
    pricing: {
      inputPerMTok: numberOr(env, 'GEMINI_INPUT_USD_PER_MTOK', listPrice.inputPerMTok),
      outputPerMTok: numberOr(env, 'GEMINI_OUTPUT_USD_PER_MTOK', listPrice.outputPerMTok)
    }
  });
}

export function modelTimeoutMsFromEnv(env: Env = process.env): number {
  return numberOr(env, 'MODEL_TIMEOUT_MS', DEFAULT_MODEL_TIMEOUT_MS);
}

export interface CheckerObservabilityOptions {
  readonly logger?: Logger;
  readonly metrics?: AppMetrics;
}

export async function createCheckerFromEnv(
  env: Env = process.env,
  obs: CheckerObservabilityOptions = {}
): Promise<ConstraintCheckerFn> {
  return createConstraintChecker({
    client: createModelClientFromEnv(env),
    timeoutMs: modelTimeoutMsFromEnv(env),
    ...(obs.logger !== undefined ? { logger: obs.logger } : {}),
    ...(obs.metrics !== undefined ? { metrics: obs.metrics } : {})
  });
}
