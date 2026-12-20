# Evidence and acceptance

[Design proposal](README.md) · [Policy](policy.md) · [Dependencies](plan.md)

The candidate must justify its extra complexity against one model with variable effort. A cheaper request is not sufficient. The [1.43.0 Go comparison](../../reports/router-1.43.0-go.md) exercised the released policies. Both Auto variants chose identical starting routes on every matched turn. It did not test goal-first. In the [live candidate pilot](../../reports/router-2-go-pilot.md), all 24 public sessions passed but the two Auto policies never diverged. Treat identical choices as inconclusive, not evidence for adding the policy.

## What the experiments show

The saved `Coding agent routing benchmark.md` covers Stages 1 to 4. The [published report](../../reports/routing-benchmark.md#sources-and-method) stops at the Stage 5 pilot. The following three sessions came later. Each used the same 60-turn Go ledger scenario with four graded checkpoints. Each configuration ran once.

| Stage 5 configuration       | Passes | Main requests | Output tokens | List-price equivalent | Minutes |
| --------------------------- | -----: | ------------: | ------------: | --------------------: | ------: |
| Fixed Sonnet `xhigh`        |    4/4 |           338 |       481,188 |                $12.58 |      71 |
| Tuned Router                |    4/4 |           205 |       148,785 |                $10.20 |      27 |
| Sonnet with variable effort |    4/4 |           189 |       121,374 |                 $5.94 |      21 |

The tuned run used Opus on turns 40, 55, and 56. The effort-only run used Sonnet at `low` on 50 turns and `xhigh` on 10. The fixed run lists Sonnet on every turn but lacks the route confirmation flag. Both routed runs have that flag.

These are subscription equivalents, not cash charges. Classifier spend is unknown. The tuned run occurred out of order. The effort-only run used Router 1.42.1 instead of 1.42.0. The other planned arms and second block did not run. The agents did different amounts of work.

The results cannot isolate the effect of switching or establish equal quality.

Three contrasts affect the design:

- In [Stage 2](../../reports/routing-benchmark.md#stages-1-and-2-limits-of-the-tests), variable effort cost more than fixed Sonnet. Do not assume that a lower effort saves money.
- In [Stage 4](../../reports/routing-benchmark.md#stage-4-hard-tasks-in-a-long-session), each Sonnet-only run missed one hard task. Both tuned runs passed both hard tasks. Table served those runs in Shadow. The tuning and test prompts overlapped. In Stage 5, fixed Sonnet passed both hard variants inside the session.
- The [documentation and lookup pair](../../reports/routing-benchmark.md#two-costly-turns) cost $4.84 and $4.31 in the Stage 4 tuned runs. In Stage 5, the tuned run cost $2.42 on turn 40 and $0.13 on turn 41. No separate grade establishes the quality of the document. Neither the prompt words nor the model switch alone explain the cost.

Source: sanitized `router-experiment/stage5/results/RESULTS.md`, 17 December 2026, and `blocks/B1/*/*.summary5.json` and `*.turns.jsonl` under that results directory. These files are outside this repository. Sum `requests`, `output`, and `usd_equiv` per arm before rounding. Group turns by `served_models` and `effort_seen`.

On turn 40, the tuned run recorded 254,752 cache write tokens. The cost calculation gives 407,603.2 equivalent tokens at the five-minute rate. The function `replay_usage` in `stage5/run_setup5.py` multiplies one-hour writes by 2/1.25. Neither count measures the extra cost relative to staying.

## Offline acceptance

Use public examples for development. For each requirement, add the following tests before use of the candidate. The files in the table are starting points, not evidence that the new tests pass.

| Area              | Test and expected result                                                                                                                                                                                                                                                                              |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1: compatibility | Extend [startup](../../../test/auto-startup.test.mjs) and [Shadow](../../../test/hook-shadow.test.mjs) tests. Match baseline requests, advice, calls, and state with the selector absent or set to classic. Reject a project selector.                                                                |
| R2: controls      | Use the [hook harness](../../../test/harness.mjs). Combine pins, keywords, effort commands, manual changes, holds, history, images, context, and cash limits. Test native pass and refusal separately.                                                                                                |
| R2: lifecycle     | Interrupt each asynchronous boundary. Reject stale reviews and duplicate writes. Test fallback, compaction, reload, resume, clear, and rollback with a pending pin.                                                                                                                                   |
| R3: effort        | Extend [wire tests](../../../test/hook-wire-effort.test.mjs). Change the first model in replay. No tool step can claim a blocked effort. Preserve numeric native effort and unrated cases. Change effort limits twice before dispatch. Expect one reassessment, then safe fallback or refusal.        |
| R3: demand        | Test missing, late, malformed, uncertain, and contradictory advice. No optional downgrade follows uncertainty. Exercise every preference in the [decision order](policy.md#decision-order) against an adequate current model. Count a repeated failure once. Reject stale or background test results. |
| R4: arithmetic    | Use independent hand calculations. Test warm, partial, cold, automatic, disabled, and split caches. Vary prefix size, expiry, lookback, context rates, compaction, and return. Test zero, missing prices, ties, and the [break-even example](policy.md#compare-an-optional-switch).                   |
| R5: boundaries    | Inject synthetic secrets. Reject leaks in new fields. Round-trip old and new fixtures. Test caps and failed writes. Trap rendering writes. Compare both interfaces with the actual request and fallback.                                                                                              |
| R6: accounting    | Insert a failed attempt, duplicate, missing response, and unpriced retry. Keep all known costs. Block incomplete comparisons. Never count an interrupted run as a zero-cost pass.                                                                                                                     |

Keep [Biome restrictions](../../../biome.json), [store call tests](../../../test/hook-store-calls.test.mjs), and [CI on the minimum host](../../../.github/workflows/ci.yml). Add tests for immutable inputs, deterministic outcomes, and agreement between hook and replay with identical facts. Do not add a runtime dependency or a host API above `MIN_CLAUDE_CODE`.

### Multi-turn screen

The [three-arm public pilot](../../reports/router-2-session-pilot.md) tested the session candidate separately from the frozen goal-first protocol. It covers startup and effort changes, not cross-model economics. In the next wave, never run a diagnostic in a scored conversation before its last user turn. Confirm with a canary that neither the classifier nor the main model can see a preceding diagnostic. If evidence is missing, stop rather than relabel a native response.

### Stage 7: separate startup from return

[Stage 7](../../reports/stage7-episode.md) compares historical receipts at matched horizons and tests a return with and without explicit caching. Keep the fixed Sonnet, Sonnet-only Table, Session Auto and Episode Auto arms separate from the earlier goal-first protocol. A 16-turn screen tests startup and the first graded task. Only the 60-turn workload covers all four tasks. Neither workload supplies the native foreground check required for a discretionary return. Do not shorten dwell or count the external grader as a routing signal.

### Public development cases

The [offline comparison](../../../experiments/adaptive/development-comparison.mjs) tests 15 hand-written [work descriptions](../../../experiments/adaptive/work-signals-cases.mjs) against a demand-only rule. It is not the live goal-first policy. Reproduce the rows from the repository root:

```sh
node --input-type=module -e "import {compareDevelopmentWork} from './experiments/adaptive/development-comparison.mjs'; console.log(JSON.stringify(compareDevelopmentWork(), null, 2))"
```

The synthetic floor changes 12 of 15 requirements. It removes 11 of 12 misses and introduces one unnecessary escalation. A wrong design label blocks a cheaper choice for an easy task. A missing label leaves a hard task below its requirement. The examples deliberately include these errors. The counts do not estimate classifier accuracy.

Each price comparison starts on Opus at `xhigh` with a warm 100,000-token prefix. Haiku at `high` starts cold. Hold the context fixed, assume full writes, 100 output tokens per request and no extra charges. All other gates allow a switch. Compare the same number of requests with and without a possible return, including expiry and re-escalation.

- An isolated read permits the cheaper route if no return is possible. The conservative comparison keeps Opus when a return is possible.
- A first read inside a design task blocks Haiku on the projected requirement alone.
- An unknown horizon or a two-request window too short for the re-escalation path gives no price decision for that comparison.

These are [tests of assumptions](../../../test/v2-development-comparison.test.mjs), not measured provider behavior. No new operation, risk or duration label reaches the live classifier. The Auto policies do not use the experimental price recommendation.

### Limits of replay

Require [Table fidelity](../../evaluation.md#read-the-report) before any comparison. Count incomplete sessions, capped prefixes, omitted turns, and unsupported cases separately. Block totals for unexplained mismatches or missing required facts.

A recorded effort hold depends on Table's first model. It cannot always determine the hold for a different first model. Current [trace inputs](../../../lib/replay-trace.mjs) also omit learned cache evidence. Supply host effort support and required cache facts in isolated fixtures. Otherwise mark affected comparisons unsupported.

The candidate uses [replayEffortFirst](../../../lib/replay.mjs) only in isolated comparisons. It needs verified history restrictions, ordered steps from index zero, and one response per request. Each operation needs explicit host support and cache evidence. If an off/on interval removes the decision during a turn, the comparison stops without results. These limits do not change the existing export format.

Replay fixes observed output lengths, failures, times, and tools. It cannot measure different answers, provider substitutions, or savings. Shadow serves Table, not a fixed model. Count one-step proposals separately by mode, profile, pin, and missing advice. Never count a proposal as a served request.

### Offline accounting

[Trial accounting](../../../experiments/adaptive/effort-trial.mjs) takes a frozen list of task, mode, and repeat combinations. For each combination, supply one row per arm: `table`, `classic`, `effort-first`, `fixed`, and `effort-only`. Do not pool different modes or task weights in one comparison.

For a **separate goal-first comparison**, set `candidate: "goal-first"` and append `goal-first` to the five arms. Keep `effort-first` as a control. With four task families and two repeats, this is 48 attempts per mode before retries. Freeze a new plan. Do not reuse outcomes or change the five-arm trial. Pass the candidate marker from the plan into every result row. A missing baseline, mixed plan or missing candidate blocks the comparison.

The [offline preflight](../../../scripts/preflight-effort-trial.mjs) reads development metadata as JSON on standard input. See the [input fixture](../../../test/v2-paired-preflight.test.mjs). It checks the stated release, checkout and plugin hashes against supplied expectations, reverses each pair of repeats and reserves the declared token costs for all attempts plus 20%. It cannot verify an installation, enforce limits, price unspecified work or prove isolation. It always returns `ready: false`. Never use a generated plan or a zero exit code as permission to execute.

Give each row an independent boolean grade in `passed`. Use null for an interruption. Include retries in `charges`. Each charge separates `cash` from list-price `equivalent` in US dollars. Each measure has four distinct amounts: `main`, `classifier`, `tools`, and `subagents`. Set a known absence to zero and an unknown amount to null.

The [test cases](../../../test/effort-trial.test.mjs) show the input format. Missing or duplicate rows block all ratios. Missing prices block the affected ratio but preserve known spend. This function does not run an agent or authorize a comparison.

## Independent trial

The [existing harness](../../evaluation.md#benchmark-harness) tests mechanics. Its installed-release smoke cannot establish checkout provenance. The [paired adapter](../paired-benchmark.md#full-paired-run-isolation) is disabled. Do not pool the separate adaptive design with this trial.

1. Before tuning, appoint an evaluator who does not tune the policy. Reserve new task families and external tests.
2. Freeze the split, hashes, task weights, scoring, order seed, repeats, stopping rules, and cost limits. Keep hidden material outside every agent workspace.
3. Use development cases for classifier contrasts, startup, effort, and cache experiments. Grade documentation separately for accuracy and compliance.
4. Freeze the candidate, classifier, catalog, ratings, and client. Match provider, permissions, seed files, and initial cache conditions.
5. Use fresh isolated copies for each arm. Randomize and counterbalance order within each task. Run serially with at least two repeats.
6. Compare Table, classic Auto, the candidate, fixed capable effort, and variable effort on one model. For goal-first, include released effort-first as a sixth arm. Use identical modes where applicable.
7. Record engine identity, requested model, reply model, effort evidence, and usage for each attempt. Do not record request text. Report substitutions and missing observations.
8. Grade without policy labels. Give tuners only aggregate results. Retire the holdout after disclosure or a change to the candidate.

## Decision rule

One task attempt passes only if all mandatory external tests pass within its limits. Include every retry in that attempt. Report each task's paired changes from pass to fail and from fail to pass by mode and repeat.

For each arm, divide the total cost of all attempts by the number of successful attempts. Zero successes gives no ratio. Include failures, retries, subagents, tools, and classifier charges once. Keep cash and list-price equivalents in separate columns. Report quota use, time, reversals, and uncertainty by task family. A missing cost blocks a verdict for that measure, not an independent grade. Never convert an unknown cash charge to zero.

Proposed screen for a larger trial, not a release rule:

- Require complete paired evidence and no invariant violation. Define critical failures before testing. Stop on any new critical failure.
- Reject a repeatable loss against Table, classic Auto, or effort only. A loss means the control passes every repeat and the candidate fails every repeat for the same task. Report losses by task family even when totals match. Require an explanation and an owner decision for every other difference in pass results.
- Compare list-price equivalents with the effort-only control. At equal pass counts, require lower cost per success. With more passes, require no increase in cost per success. Otherwise retain the simpler control. Refer a quality gain at higher cost to the owner.

This screen compares whole policies. It does not measure the contribution of optional price switches or new classifier fields. Those need separate trials against the frozen M4 candidate with only one change per comparison.

Small samples cannot prove non-inferiority. Before a confirmatory trial, the owner and evaluator must fix the acceptable quality difference by family, weights, sample size, and uncertainty method. The existing [cutover and rollback rules](../paired-benchmark.md#cutover-rule) remain separate and unchanged. No result automatically changes a default.
