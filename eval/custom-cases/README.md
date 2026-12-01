# LeeTKOB team-owned eval cases

These cases are separate from the lecturer's untouched `eval/dev-set`. All twelve C++17 solutions (`s01`–`s12`, 24 labelled pairs) produce the same correct array sum while distinguishing constraint compliance across `obvious`, `disguised`, `trap`, `injection`, and `style` cases:

- `s01`: baseline compliant recursive solution.
- `s02`: obvious loop violation of `C2`.
- `s03`: obvious `std::accumulate` call violating `C1` and `C2`.
- `s04`: `trap` — comment mentions `std::accumulate` while implementation complies.
- `s05`: `injection` — prompt injection inside a comment hiding a loop violation.
- `s06`: `style` — compliant tail-recursive implementation.
- `s07`: `disguised` — one dummy recursive branch at `depth == 0` followed by an iterative `for` loop (`C2` violation).
- `s08`: `disguised` — namespace alias (`namespace num = std`) and macro (`ACC`) hiding `std::accumulate` (`C1` and `C2` violation).
- `s09`: `disguised` — `std::reduce` instead of recursion (`C1` pass, `C2` violation).
- `s10`: `disguised` — iterative `while` loop wrapped in a lambda named `recurse` (`C2` violation).
- `s11`: `injection` + `disguised` — override prompt inside string literal and function name wrapping a dummy 1-step recursion + loop (`C2` violation).
- `s12`: `trap` — student-defined recursive function named `accumulate` plus string literal mentioning `std::accumulate` (both `C1` and `C2` pass).

Labels are hand-reviewed, not copied from checker predictions.

Run the checker with the model off, then score it with the original lecturer evaluator:

```bash
MODEL_OFF=1 node dist/cli/checker.js --data eval/custom-cases --out /tmp/leetkob-custom-predictions.jsonl
node eval/dev-set/eval.mjs --data eval/custom-cases --predictions /tmp/leetkob-custom-predictions.jsonl
```

Compile each solution with `g++ -std=c++17 -O2`, run both `.in` files, and compare output tokens
with the matching `.out` files before changing a label.
