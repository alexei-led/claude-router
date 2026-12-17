# How to choose a route

[Design proposal](README.md) · [Contracts](architecture.md) · [Acceptance](evaluation.md)

The first candidate changes one choice in Auto. For ordinary work, it selects effort on the current model instead of switching for price. It keeps [Auto's demand rules](../../auto-engine.md#demand-adjustments). Demand is the capability that the task needs. The current mode adjusts the requirement.

## Decision order

```mermaid
flowchart TD
  A["Apply controls<br/>and constraints"] --> B{"Ordinary choice?"}
  B -->|No| C["Use existing rules"]
  B -->|Yes| D{"Adequate effort<br/>on this model?"}
  D -->|No| E["Use Auto target"]
  D -->|Yes| F["Select effort"]
  E --> G["Apply move rules"]
  F --> G
  classDef core fill:#ecfdf5,stroke:#059669,color:#064e3b
  classDef stay fill:#f1f5f9,stroke:#64748b,color:#0f172a
  class A,B,D,F,G core
  class C,E stay
```

Honor manual control, command precedence, and [one-turn pins](../../auto-engine.md#pins-keywords-and-later-steps). For automatic selection, project the effort that the host can send. Apply [hard constraints](../../auto-engine.md#hard-constraints) to the resulting pairs. Use the physical model, not its alias.

Find Auto's original target and preference on these pairs. Retain the qualified pool before selection of a single target. Use the first applicable row below to decide whether to replace that target. Never change the order of Auto's own [move rules](../../auto-engine.md#move-reasons).

| Situation                                                          | Target decision                                                                    |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Pin, keyword, or effort command                                    | Keep the existing command path and restoration rules.                              |
| No eligible route                                                  | Keep conditional native fallback. If Auto excludes the native model, send nothing. |
| Forced change, external reentry, escalation, or recovery hold      | Keep Auto's target. Never require `max` before escalation.                         |
| Startup or explicit mode or catalog change                         | Keep Auto's target and its evidence requirements.                                  |
| Only unrated or insufficient routes, or unknown current capability | Keep the [existing fallback](../../auto-engine.md#target). Do not infer a rating.  |
| `prefer-plan`                                                      | Keep Auto's plan preference over credits.                                          |
| `plan-pressure`                                                    | Keep Auto's credit preference under plan pressure.                                 |
| `credit-gap`                                                       | Keep Auto's preference for the capability gain.                                    |
| `quality-headroom`                                                 | Keep Auto's preference for extra capability.                                       |
| No usable advice                                                   | Keep outage handling. Keep an adequate current pair. Otherwise use Auto's target.  |
| All other cases                                                    | This is an ordinary choice. Apply the effort rule below.                           |

A preference can change the model even if the current model is adequate. Use the existing preference calculation. Do not infer a preference from the name of the final move. An earlier move rule can supply a different reason.

## Select effort

Compare demand with the last accepted demand, not with the last classifier answer. A decision to keep the same route can also accept demand. Use [supported effort order](../../../lib/modes.mjs) and actual capability ratings. A higher effort is not itself a rating.

- If the current pair no longer qualifies, target the lowest adequate effort on that model. If none qualifies, keep Auto's target.
- If demand fell and the pair qualifies, target the lowest adequate named effort no higher than the current level. If changing effort can lose the prefix, keep the current pair. If cache scope is unknown, keep it too.
- Otherwise keep the adequate pair. Do not reorder a numeric or unknown session effort.

Apply Auto's move rules once. A target does not authorize a move. Keep votes, dwell, holds, and checkpoint tests. Report a pending shortfall if a move cannot pass. If only the effort changes, count it as an effort change, not a model switch.

For example, suppose both the current model at `high` and another model at `medium` meet the new demand. The current model at `low` does not. Without a preference, test `high` on the current model first. With `quality-headroom`, keep Auto's target even if that requires a switch.

## Compare an optional switch

This experiment is offline only. It cannot change the first candidate. A later proposal needs separate approval and a paired trial with and without this exception.

Compare a switch with the best feasible action on the current model. Compare both over the same number of main requests, including the next one. A turn can contain many requests.

| Term           | Calculation for each action                                                                                      |
| -------------- | ---------------------------------------------------------------------------------------------------------------- |
| First request  | Use the next context, input with prefix reuse or a miss, and an output range. Include the first write here only. |
| Later requests | Add input, output and tool costs up to the checkpoint. Use the context and prices for each request.              |
| Return         | Add only the extra cost of lost reuse on a possible return. For a downgrade, include possible escalation back.   |
| Other costs    | Include extra classifier calls and corrections. Cancel a common term only when both actions incur the same cost. |

Freeze a finite scenario table per fixture before comparison. Specify request count, prompt sizes, output bounds, and the price schedule. Test no return and returns with full, partial, and no reuse. Include the full miss case for an uncertain prefix. Give tools, corrections, and classifier calls explicit bounds or mark them unknown.

Synthetic limits test sensitivity. They do not establish limits for real sessions.

For each scenario, subtract the lower cost of staying from the upper cost of switching. Require a negative result in every scenario. A tie, missing bound, or unknown horizon cannot justify a switch. Among qualifying switches, choose the smallest upper difference. Use Auto's tie order. Keep its vote, hold, dwell, and checkpoint gates.

Example: the first request costs $0.60 more. A return can add $0.30. Each later request saves $0.05. With equal other costs, 18 later requests only break even. The switch needs at least 19 later requests in this scenario.

Use [cost.mjs](../../../lib/cost.mjs) for `nextContextTokens`, `ratesAt`, `routeCacheKey` and `inputBounds`. Its estimates are not guaranteed limits. Include a full miss if reuse is uncertain. Do not add `switchingTaxUsd` to a first request that already includes the miss. Do not add fixed return odds to a return scenario. Keep `policy.returnRule` separate as an existing move test.

Use the smaller of the observed reusable prefix and the next context. Test partial reuse, elapsed time, requests away, and the provider's cache policy. Treat an unobserved block count as unknown. Give no credit for past writes. Recalculate after expiry or compaction. Defer optional moves near a known compaction boundary. Do not predict that boundary from the turn number.

## Test the signals separately

Use synthetic inputs only for new signals. Keep the classifier request unchanged. Each row is a development contrast, not a new source of live advice.

| Situation                                       | Expected response or experiment                                                                                          |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Read code before a known design change          | Use the goal and the current step. Compare eligible Haiku, Sonnet `high`, and Opus starts on fresh histories only.       |
| Describe locks versus design locks              | Test operation labels `describe`, `apply`, `design`, and `unknown`. A topic alone cannot justify escalation.             |
| One hard step inside a long task                | Label difficulty duration separately from work left to the checkpoint. Test one request, a bounded sequence, or unknown. |
| A change risks data loss or lacks a direct test | Test a higher requirement in isolation. A prediction cannot lower the current requirement or grant permission.           |
| A correction fails again                        | Count the existing failure signature and index once. Keep the escalation hold. A missing input is not a failed solution. |
| A service refuses a request                     | Use the existing outage or provider hold path. More effort cannot fix a quota error.                                     |
| A test passes, then a file changes              | Discard the stale result. Use [observed progress](../../../lib/facts.mjs), not a prediction of completion.               |

Keep the existing minimum stay. The default eight requests exceed the six-request estimate for explicit cache reuse. Test a shorter stay after a fresh checkpoint only as a separate simulation. A fast return is not a success criterion.
