# Router 2.0.0 release scope

The baseline is [v1.43.0](https://github.com/alexei-led/claude-router/releases/tag/v1.43.0), not the release target. It delivered opt-in effort-first Auto, command and fallback protection, proposal evidence, and synthetic comparisons. It did not establish a cost or quality advantage.

The [first design](README.md) describes that baseline experiment. The next release needs a usable policy, not only new configuration or a new version number.

## Candidate status

The 2.0 interface offers **Table** and **Auto**, not a choice of algorithms. Selecting Auto in a project enables the adaptive path unless the user explicitly set a profile policy. Existing selections do not change on upgrade. Shadow remains a diagnostic command. See [upgrade and rollback](../../user-guide.md#upgrading-from-143).

[Stage 8](stage8-screen.md) tests one intermediate effort before an ordinary model upgrade. The [threshold analysis](../../reports/stage8-contrast.md) shows why a retry can erase the time advantage before it erases the price advantage. The [live screen](../../reports/stage8-screen.md) stopped on a client update before any candidate cell qualified. Only loopback exercises the intermediate step. No measured benefit is established.

The [live four-turn comparison](../../reports/router-2-session-pilot.md) verified different effort paths and passing code checks. It did not establish model switching or a general savings claim. Diagnostic commands affected the routed conversations.

The opt-in candidate is [Episode](../../auto-engine.md#episode-routing). [Session](../../auto-engine.md#session-routing) remains a separate Auto control. Both preserve the effort-first gates. Episode can combine two easy classifier labels at startup and consider a verified return after ordinary dwell. [Stage 7](../../reports/stage7-episode.md) verifies these differences on loopback and tests the assumptions against [Stage 6](../../reports/stage6-ledger.md). In the [16-turn live comparison](../../reports/stage7-episode.md#live-four-arm-results), Episode started lower than Session. Sonnet-only Table cost less and finished faster than both. All four arms passed the one graded task. Speed is observational. Early returns remain a [simulation](../../../experiments/adaptive/return-window.mjs). Router does not request compaction.

The [1.43.0 coding comparison](../../reports/router-1.43.0-go.md) found no difference in Auto starting routes. The new [goal-first experiment](../../auto-engine.md#goal-first) changes one startup choice using existing advice. The hook, replay and [loopback checks](../../evaluation.md#compatibility-checks) exercise the difference. The [session report](../../user-guide.md) reads existing counters.

The [projected work signals](evaluation.md#public-development-cases) remain offline. Episode uses a separate, stricter cost comparison. The [local rehearsal](../../reports/router-2-rehearsal.md) checked the minimum host, dispatch and public grader controls. The [live development pilot](../../reports/router-2-go-pilot.md) passed 24 of 24 sessions without a single qualifying goal-first decision. The policy comparison remains inconclusive. Independent grading, enforceable live spending controls and a publication decision remain open. No evidence here supports changing the default.

## Acceptance criteria

| Item | Output | Acceptance |
| --- | --- | --- |
| Work signals | Distinguish the operation from its subject, the goal from the next step, and difficulty duration from work remaining. | Change one signal at a time. Count missed requirements, unnecessary escalations, and unknowns. Do not infer completion from a label. |
| Startup and recovery | Compare eligible first routes by goal, risk, and available evidence. Keep existing controls and error recovery. | Test a first read inside a difficult task, isolated lookups, missing ratings, repeated failures, and service outages. No forced model family. |
| Economics | Compare effort, switch, hold, return, and possible reentry through a checkpoint. | Include partial reuse, expiry, requests away, compaction, corrections, and overhead once. Unknown costs cannot justify a price move. |
| Decision policy | Integrate supported signals into one opt-in Auto path, with the same decisions in replay. | Keep hard constraints, pins, and effort limits. Use a checkpoint to test shorter dwell. Block unproven exceptions from serving. |
| Session report | Show recorded outcomes and cost coverage without user text. | Distinguish estimates, missing costs, and actual replies. Report neither savings nor successful tasks without evidence. |
| Paired evaluation | Freeze a balanced order, independent grades, provenance, resource bounds, and rollback conditions. | Reject incomplete cells, missing prices, unsafe isolation, or a wrong engine. Run no paid trial without approval. |

## Delivery order

1. Build the signal comparisons, cost comparisons, and trial preflight in parallel from the released baseline.
2. Add a local session report. Use existing records without new network calls.
3. Compare each policy change against the baseline on the same public development cases. Keep negative results.
4. Connect accepted changes to the hook and replay. Test actual requests, both interfaces, reloads, and rollback.
5. Prove isolation with synthetic inputs before any independent trial. Freeze the candidate before grading.
6. Run release checks and submit the exact candidate for publication approval as `v2.0.0`.

## Gates

Use the [evaluation contract](evaluation.md#decision-rule). The initial four-task split gives 40 attempts per mode with five arms and two repeats. The [separate goal-first protocol](evaluation.md#offline-accounting) adds a sixth arm for 48 attempts per mode. It is a smoke test, not evidence of general quality. A new policy needs its own frozen comparison against the released effort-first policy. Do not relabel an existing arm or reuse disclosed outcomes for tuning.

The [default cutover rule](../paired-benchmark.md#cutover-rule) remains independent of the version. Keep Table and classic Auto available. Do not silently change existing profiles, disclose additional text, or make new paid calls. Keep the shipped classifier request unchanged until a separate contract and validation permit a change.
