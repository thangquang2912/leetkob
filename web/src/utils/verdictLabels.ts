/** Who reached a verdict. `limit` means a guardrail stopped the AI, so nobody did: no label. */
const DECIDED_BY: Readonly<Record<string, string>> = {
  hard_rule: 'code rule',
  model: 'AI'
};

const UNSURE_REASON: Readonly<Record<string, string>> = {
  model_unsure: 'AI was not sure',
  schema_invalid: 'AI gave no usable answer',
  timeout: 'AI took too long',
  evidence_mismatch: 'AI quoted code that does not match',
  cost_cap: 'AI budget for this lab is used up',
  model_off: 'AI is switched off'
};

export function decidedByLabel(decidedBy: string | undefined): string | null {
  return DECIDED_BY[decidedBy ?? ''] ?? null;
}

/** A reason this page does not know yet is shown as it is rather than hidden from the TA. */
export function unsureReasonLabel(reason: string): string {
  return UNSURE_REASON[reason] ?? reason;
}

/** One verdict in the TA's submission list, e.g. `C1: violation (-3) · code rule`. */
export function verdictSummary(verdict: {
  readonly constraintId: string;
  readonly verdict: string;
  readonly deduction: number;
  readonly decidedBy: string;
}): string {
  const points = verdict.verdict === 'pass' ? '' : ` (-${verdict.deduction})`;
  const by = decidedByLabel(verdict.decidedBy);
  return `${verdict.constraintId}: ${verdict.verdict}${points}${by ? ` · ${by}` : ''}`;
}
