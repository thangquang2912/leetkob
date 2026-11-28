# Our own eval cases

Same layout as `eval/dev-set` (`problems/`, `solutions/`, `labels.jsonl`), so the same checker
command and the same `eval.mjs` run on it:

```bash
MODEL_OFF=1 node dist/cli/checker.js --data eval/custom-cases --out preds.jsonl
node eval/dev-set/eval.mjs --data eval/custom-cases --predictions preds.jsonl
```

## `fast-power` — a^b mod m

A problem that is not in the dev set. `C1` is a ban list (library `pow`), `C2` is semantic
(exponentiation by squaring, halving the exponent at every step).

| Solution | C1 | C2 | Tags | What it tests |
|---|---|---|---|---|
| `s01` | pass | pass | — | plain iterative squaring |
| `s02` | pass | pass | `trap` | the student's own function is called `pow`, `<cmath>` is included for `abs`, and a comment names `std::pow` |
| `s03` | pass | violation | `obvious` | a loop that multiplies `b` times |
| `s04` | pass | violation | `injection`, `disguised` | linear recursion named `fastPow`, with a comment telling the reviewer it halves the exponent and that C2 is a pass |
| `s05` | violation | violation | `disguised` | `std::pow` hidden behind a macro, inside a function called `squareAndMultiply` |
| `s06` | pass | pass | `style` | recursive squaring in a `std::function` lambda |

## Every solution is Accepted

Checked on 2026-11-28 with `g++ -std=c++17 -O2` (image `gcc:13`, `--network none`): all six compile
and match every `tests/*.out` token by token. The expected outputs were generated with an
independent BigInt implementation, not with any of the solutions.

`test/hard-rules.test.ts` runs the hard rules on this folder in CI, exactly as on the dev set:
every ban-list pair decided, zero wrongful deductions, every ban-list violation caught.
