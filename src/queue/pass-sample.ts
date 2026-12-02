// The random share of pass verdicts the TA reviews before Publish (brief section 3: "a random 10%
// of the pass verdicts"). The size is rounded up and the draw is uniform, so no position — in
// particular the first submissions — is favoured.

export const DEFAULT_PASS_SAMPLE_RATE = 0.1;

export interface PassSampleOptions {
  /** Share of pass verdicts to review, 0..1. */
  readonly rate: number;
  /** Uniform random number in [0, 1). Math.random in production, seeded in tests. */
  readonly random: () => number;
}

/** ceil(rate × passes). The epsilon keeps 0.1 × 30 (3.0000000000000004) at 3. */
export function sampleSize(passes: number, rate: number): number {
  if (passes <= 0 || rate <= 0) return 0;
  return Math.min(passes, Math.ceil(passes * rate - 1e-9));
}

/** k distinct items drawn uniformly (partial Fisher–Yates); the input array is not modified. */
export function pickRandomSample<T>(items: readonly T[], k: number, random: () => number): T[] {
  const pool = [...items];
  const count = Math.min(Math.max(0, k), pool.length);
  for (let i = 0; i < count; i++) {
    const j = i + Math.floor(random() * (pool.length - i));
    const picked = pool[j];
    const current = pool[i];
    if (picked === undefined || current === undefined) break;
    pool[i] = picked;
    pool[j] = current;
  }
  return pool.slice(0, count);
}
