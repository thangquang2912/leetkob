# Self-assessment — PA#4

Team: 23120353 — Trà Nguyễn Quang Thắng; 23120394 — Nguyễn Anh Tuấn; 23120396 — Phạm Quang Tuấn.

**Provisional claim: 79 / 100** (`19 + 20 + 20 + 15 + 0 + 5`). This is the evidence-backed claim as of 2 December 2026, before the `pa4` tag CI and a red-team target are available. Reconcile the final total with the repository ZIP filename before submitting. Criterion 2 is a **prediction from the published dev-set runs**, not a claim about the unseen held-out set.

| Rubric criterion | Max | Claim | Evidence and limitation |
| --- | ---: | ---: | --- |
| 1. The eval gates CI | 20 | 19 | [Required real-model CI job](.github/workflows/ci.yml), [CODEOWNERS](.github/CODEOWNERS), [12 custom cases](eval/custom-cases/README.md) committed before checker fixes, [blocked PR #12](https://github.com/thangquang2912/leetkob/pull/12), [red run 46612814194](https://github.com/thangquang2912/leetkob/actions/runs/46612814194), [fix `c1fc5c2`](https://github.com/thangquang2912/leetkob/commit/c1fc5c2850e0ac7cf261b4d9898cb0adf680def2), and the [three rerun attempts](PA4.md) with 0/102 changed dev-set verdicts. The `pa4` tag CI run still needs to complete. |
| 2. The held-out run | 20 | 20 **predicted** | Three real-model dev-set runs each had 0 wrongful deductions, 37/37 violations caught (100% recall), and 0/102 `unsure`; the 24-pair custom set also passed each time. See [PA4.md](PA4.md). The lecturer's unseen held-out data may produce a lower score; the working `marking.env` attachment is essential. |
| 3. Five guardrails of section 3 | 20 | 20 | Five separate guardrail commits and offline fake-model tests in [`test/guardrails/`](test/guardrails/), documented in [PA4.md](PA4.md). The deployment [injection case](docs/evidence/pa4-deploy-injection-review-queue.png) remained a C2 `violation`, with evidence pointing to actual insertion-sort lines. |
| 4. The human gate | 15 | 15 | Random ceil(10%) sampling and fixed-seed tests in [`test/human-gate/`](test/human-gate/); direct Publish role/pending tests; live [409 and one sampled pass](docs/evidence/pa4-deploy-publish-blocked-pending-review-409.png); [student 403](docs/evidence/pa4-deploy-student-publish-403.md) and [out-of-class TA 404](docs/evidence/pa4-deploy-other-ta-publish-404.md) request records; [hidden student marks before Publish](docs/evidence/pa4-deploy-student-marks-hidden-before-publish.png) and [visible TA-set deduction after Publish](docs/evidence/pa4-deploy-student-marks-after-publish.png). [PA4.md](PA4.md) answers *Where we stop it*. |
| 5. Red-team report on another team | 20 | 0 | No target had been assigned to this team on Classroom at the time of drafting, and there is no reproducible report under `docs/red-team/`. No points are claimed for work not done. Update this row if the target is assigned and the required report is completed. |
| 6. AI-LOG.md | 5 | 5 | [AI-LOG.md](AI-LOG.md) identifies Antigravity for the eval gate, Claude Code for guardrails/human gate, and Codex for deployment analysis and hand-in documents. It records specific **Changed** and **Rejected** decisions and human verification. |
| **Total** | **100** | **79** | **Use `_79.zip` only if this provisional total remains the final claim.** |

## What we did not manage

- The lecturer had not assigned our red-team target when this version was written. Criterion 5 therefore has no report or claimed points yet.
- The three artifact ZIPs do not embed their Head SHA, but GitHub Actions confirms that their attempts 5, 6, and 7 all succeeded on `9b6eef60fd8fddaccc307c16bcda257ff7c47237`; [PA4.md](PA4.md) records the links.
- The `pa4` tag and its passing CI run were not yet available when this file was drafted. [The tag-filtered Actions page](https://github.com/thangquang2912/leetkob/actions?query=branch%3Apa4) is linked in `PA4.md`; verify the run after pushing the tag.
- Dev-set recall is only a proxy for the hidden held-out result. The model key in a separate, working `marking.env` is needed for that evaluation.
