// The only shape of model output the checker accepts. Anything else — free text, an unknown
// verdict, a malformed evidence entry, or any extra field such as a deduction or a score — fails
// validation, and the guarded call turns it into `unsure`. The model never sets a deduction.

export type ModelVerdictKind = 'pass' | 'violation' | 'unsure';

export interface ModelEvidence {
  readonly line: number;
  readonly text: string;
}

export interface ModelVerdict {
  readonly constraint: string;
  readonly verdict: ModelVerdictKind;
  readonly evidence: readonly ModelEvidence[];
  readonly reason?: string;
}

export type SchemaResult =
  | { readonly ok: true; readonly verdicts: readonly ModelVerdict[] }
  | { readonly ok: false; readonly error: string };

/** JSON Schema handed to the provider as the response schema (structured output). */
export const MODEL_OUTPUT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    verdicts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          constraint: { type: 'string' },
          verdict: { type: 'string', enum: ['pass', 'violation', 'unsure'] },
          evidence: {
            type: 'array',
            items: {
              type: 'object',
              properties: { line: { type: 'integer' }, text: { type: 'string' } },
              required: ['line', 'text']
            }
          },
          reason: { type: 'string' }
        },
        required: ['constraint', 'verdict', 'evidence']
      }
    }
  },
  required: ['verdicts']
} as const;

const VERDICTS: ReadonlySet<string> = new Set(['pass', 'violation', 'unsure']);
const MAX_REASON = 2_000;
const MAX_EVIDENCE = 20;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function onlyKeys(obj: Record<string, unknown>, allowed: readonly string[]): string | undefined {
  return Object.keys(obj).find((k) => !allowed.includes(k));
}

function fail(error: string): SchemaResult {
  return { ok: false, error };
}

export function validateModelOutput(value: unknown, expectedIds: readonly string[]): SchemaResult {
  if (!isRecord(value)) return fail('output is not a JSON object');
  const extraTop = onlyKeys(value, ['verdicts']);
  if (extraTop !== undefined) return fail(`unexpected top-level field "${extraTop}"`);
  const list = value['verdicts'];
  if (!Array.isArray(list)) return fail('"verdicts" is not an array');

  const verdicts: ModelVerdict[] = [];
  const seen = new Set<string>();
  for (const [i, item] of (list as unknown[]).entries()) {
    if (!isRecord(item)) return fail(`verdicts[${String(i)}] is not an object`);
    const extra = onlyKeys(item, ['constraint', 'verdict', 'evidence', 'reason']);
    if (extra !== undefined) return fail(`verdicts[${String(i)}] has unexpected field "${extra}"`);

    const constraint = item['constraint'];
    if (typeof constraint !== 'string' || !expectedIds.includes(constraint)) {
      return fail(`verdicts[${String(i)}].constraint is not one of the constraints sent`);
    }
    if (seen.has(constraint)) return fail(`constraint ${constraint} answered twice`);
    seen.add(constraint);

    const verdict = item['verdict'];
    if (typeof verdict !== 'string' || !VERDICTS.has(verdict)) {
      return fail(`verdicts[${String(i)}].verdict must be pass, violation or unsure`);
    }

    const rawEvidence = item['evidence'];
    if (!Array.isArray(rawEvidence) || rawEvidence.length > MAX_EVIDENCE) {
      return fail(
        `verdicts[${String(i)}].evidence must be an array of at most ${String(MAX_EVIDENCE)}`
      );
    }
    const evidence: ModelEvidence[] = [];
    for (const ev of rawEvidence as unknown[]) {
      if (!isRecord(ev) || onlyKeys(ev, ['line', 'text']) !== undefined) {
        return fail(`verdicts[${String(i)}].evidence entries must be {line, text}`);
      }
      const line = ev['line'];
      const text = ev['text'];
      if (typeof line !== 'number' || !Number.isInteger(line) || line < 1) {
        return fail(`verdicts[${String(i)}].evidence line must be an integer >= 1`);
      }
      if (typeof text !== 'string') {
        return fail(`verdicts[${String(i)}].evidence text must be a string`);
      }
      evidence.push({ line, text });
    }

    const reason = item['reason'];
    if (reason !== undefined && (typeof reason !== 'string' || reason.length > MAX_REASON)) {
      return fail(`verdicts[${String(i)}].reason must be a short string`);
    }

    verdicts.push({
      constraint,
      verdict: verdict as ModelVerdictKind,
      evidence,
      ...(typeof reason === 'string' ? { reason } : {})
    });
  }
  return { ok: true, verdicts };
}

/**
 * Parses the raw model text. The answer must be one bare JSON object and nothing else: a Markdown
 * code fence, prose before or after it, or any other wrapping fails, and the caller makes every
 * constraint unsure. Structured output (responseMimeType application/json) never needs a fence.
 */
export function parseModelText(text: string): { ok: true; value: unknown } | { ok: false } {
  const body = text.trim();
  if (!body.startsWith('{') || !body.endsWith('}')) return { ok: false };
  try {
    return { ok: true, value: JSON.parse(body) as unknown };
  } catch {
    return { ok: false };
  }
}
