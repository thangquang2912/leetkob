// Gemini REST client (generateContent). The API key is passed in by the composition root
// (CLI or worker) from the host environment; it is never logged, never put in a URL, and never
// reaches the C++ sandbox. Structured output is requested with the checker's JSON schema.

import type { ModelCallRequest, ModelCallResponse, ModelClient } from './guarded-call.js';
import { MODEL_OUTPUT_JSON_SCHEMA } from './schema.js';

export interface GeminiPricing {
  /** USD per 1M input tokens. */
  readonly inputPerMTok: number;
  /** USD per 1M output tokens (thinking tokens are billed as output). */
  readonly outputPerMTok: number;
}

// gemini-2.5-flash paid-tier list price (text). Override with GEMINI_*_USD_PER_MTOK if it changes.
export const GEMINI_25_FLASH_PRICING: GeminiPricing = { inputPerMTok: 0.3, outputPerMTok: 2.5 };

export interface GeminiClientOptions {
  readonly apiKey: string;
  readonly model?: string;
  readonly baseUrl?: string;
  readonly pricing?: GeminiPricing;
  readonly thinkingBudget?: number;
  readonly maxRetries?: number;
  readonly fetchFn?: typeof fetch;
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

interface GeminiUsage {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
}

interface GeminiResponse {
  responseId?: string;
  modelVersion?: string;
  usageMetadata?: GeminiUsage;
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
}

const RETRYABLE = new Set([429, 500, 502, 503, 504]);

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('aborted'));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new Error('aborted'));
      },
      { once: true }
    );
  });
}

export function estimateCostUsd(
  pricing: GeminiPricing,
  promptTokens: number,
  outputTokens: number
): number {
  const cost =
    (promptTokens * pricing.inputPerMTok + outputTokens * pricing.outputPerMTok) / 1_000_000;
  return Math.round(cost * 1e8) / 1e8;
}

export function createGeminiClient(options: GeminiClientOptions): ModelClient {
  if (options.apiKey.trim() === '') throw new Error('GEMINI_API_KEY is empty');
  const model = options.model ?? 'gemini-2.5-flash';
  const baseUrl = (options.baseUrl ?? 'https://generativelanguage.googleapis.com').replace(
    /\/+$/,
    ''
  );
  const pricing = options.pricing ?? GEMINI_25_FLASH_PRICING;
  const maxRetries = options.maxRetries ?? 3;
  const fetchFn = options.fetchFn ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const url = `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  return {
    model,
    async call(request: ModelCallRequest): Promise<ModelCallResponse> {
      const body = JSON.stringify({
        systemInstruction: { parts: [{ text: request.system }] },
        contents: [{ role: 'user', parts: [{ text: request.user }] }],
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json',
          responseSchema: MODEL_OUTPUT_JSON_SCHEMA,
          ...(options.thinkingBudget !== undefined
            ? { thinkingConfig: { thinkingBudget: options.thinkingBudget } }
            : {})
        }
      });

      for (let attempt = 0; ; attempt += 1) {
        const res = await fetchFn(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': options.apiKey },
          body,
          signal: request.signal
        });
        if (RETRYABLE.has(res.status) && attempt < maxRetries) {
          await sleep(2_000 * 2 ** attempt, request.signal);
          continue;
        }
        if (!res.ok) {
          // The error body may echo the request; keep only the status and a short provider message.
          const detail = (await res.text()).slice(0, 300).replace(/\s+/g, ' ');
          throw new Error(`Gemini HTTP ${String(res.status)}: ${detail}`);
        }
        const json = (await res.json()) as GeminiResponse;
        const parts = json.candidates?.[0]?.content?.parts ?? [];
        const text = parts
          .filter((p) => p.thought !== true)
          .map((p) => p.text ?? '')
          .join('');
        const promptTokens = json.usageMetadata?.promptTokenCount ?? 0;
        const outputTokens =
          (json.usageMetadata?.candidatesTokenCount ?? 0) +
          (json.usageMetadata?.thoughtsTokenCount ?? 0);
        return {
          text,
          providerRequestId: json.responseId ?? res.headers.get('x-request-id') ?? null,
          model: json.modelVersion ?? model,
          promptTokens,
          outputTokens,
          costUsd: estimateCostUsd(pricing, promptTokens, outputTokens)
        };
      }
    }
  };
}
