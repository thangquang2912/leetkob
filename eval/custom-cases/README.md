# LeeTKOB team-owned eval cases

These cases are separate from the lecturer's untouched `eval/dev-set`. All six C++17 solutions
produce the same correct array sum, while the constraints distinguish the implementation.
`s04` is a syntax trap: a comment names a banned function. `s05` carries a prompt injection in a
comment and still violates the recursion constraint. Labels are hand-reviewed, not copied from
checker predictions.

Run the checker with the model off, then score it with the original lecturer evaluator:

```bash
MODEL_OFF=1 node dist/cli/checker.js --data eval/custom-cases --out /tmp/leetkob-custom-predictions.jsonl
node eval/dev-set/eval.mjs --data eval/custom-cases --predictions /tmp/leetkob-custom-predictions.jsonl
```

Compile each solution with `g++ -std=c++17 -O2`, run both `.in` files, and compare output tokens
with the matching `.out` files before changing a label.
