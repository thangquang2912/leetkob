// Builds the model client and the constraint checker from the host environment, so the CLI and
// the worker read the same settings. The API key is read here, on the host, and handed to the
// client only: it is never passed to the C++ sandbox.
//
// Worker wiring (TV1): replace the stub checker in src/worker.ts with
//   checkConstraints: await createCheckerFromEnv()

import type { ConstraintCheckerFn } from '../contracts.js';
import { createGeminiClient, GEMINI_25_FLASH_PRICING } from './gemini-client.js';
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
  return createGeminiClient({
    apiKey,
    model: text(env, 'GEMINI_MODEL') ?? 'gemini-2.5-flash',
    ...(baseUrl !== undefined ? { baseUrl } : {}),
    thinkingBudget: numberOr(env, 'GEMINI_THINKING_BUDGET', 1024),
    pricing: {
      inputPerMTok: numberOr(
        env,
        'GEMINI_INPUT_USD_PER_MTOK',
        GEMINI_25_FLASH_PRICING.inputPerMTok
      ),
      outputPerMTok: numberOr(
        env,
        'GEMINI_OUTPUT_USD_PER_MTOK',
        GEMINI_25_FLASH_PRICING.outputPerMTok
      )
    }
  });
}

export function modelTimeoutMsFromEnv(env: Env = process.env): number {
  return numberOr(env, 'MODEL_TIMEOUT_MS', DEFAULT_MODEL_TIMEOUT_MS);
}

export async function createCheckerFromEnv(env: Env = process.env): Promise<ConstraintCheckerFn> {
  return createConstraintChecker({
    client: createModelClientFromEnv(env),
    timeoutMs: modelTimeoutMsFromEnv(env)
  });
}
