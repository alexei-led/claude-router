# Router 2.0: when to change models

[Router 2.0.0 release scope](release.md) lists the remaining work. The first candidate below shipped in v1.43.0 as the optional `effort-first` policy in Auto. It did not change the default.

Test whether Router can reduce the cost per successful task without losing correct results. Keep the main model when a change of effort meets the requirement. Switch when the task needs a different capability. Keep Auto's payment and quality preferences. Test other switches for savings offline only.

A route is a model and an effort level. An episode is the work to the next checkpoint. A checkpoint gives evidence of progress, not proof of task success. An independent test decides success.

## Design choice

| Choice                                       | Benefit                                                                                            | Limit                                                                                                  |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Evaluate one model with variable effort only | Smallest change. No model switch costs.                                                            | Cannot recover by switching to a more capable model.                                                   |
| Test an optional policy in Auto (selected)   | Test effort selection without losing Auto's recovery rules. Keep the existing engines as controls. | Needs capability ratings, separate evaluation, and a way back to current Auto.                         |
| Build a predictor for the full task          | Can account for future errors and returns.                                                         | No reliable probabilities or independent training set. A bad estimate can suppress a necessary change. |

Use the second choice with the [acceptance rules](evaluation.md#decision-rule) and [work sequence](plan.md). Start with offline tests. Prefer the simpler control if the candidate adds no measured benefit. This comparison evaluates the policy as a whole. It cannot isolate the effect of switching. Approval does not authorize spending, live sessions, publication, a default change, or a release.

## Requirements

| ID  | Required behavior                                                                            | Evidence before use                                                                |
| --- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| R1  | Keep Table as the default. Keep current Auto and Shadow behavior without explicit selection. | Compare requests, classifier calls, state and displayed decisions on old profiles. |
| R2  | Respect manual control, pins, history limits, provider restrictions, and failure recovery.   | Exercise each exclusion, the final request, and each fallback.                     |
| R3  | Try feasible effort first in ordinary choices. Keep the capability requirement.              | Compare the same work with a fixed model, effort only, and both engines.           |
| R4  | Test the cost of a possible return offline. Distinguish unknown cost from zero.              | Reconcile request costs and test the decision at both ends of each range.          |
| R5  | Explain the decision without new user text in records or new data destinations.              | Compare both interfaces with request evidence. Test redaction and storage limits.  |
| R6  | Count failed attempts and retries. Keep quality, list price, cash, quota, and time separate. | Use independent grades and a complete cost record for each comparison.             |

## Scope

The candidate applies to the main conversation. It uses the configured catalog, not a fixed list of Claude models. Sonnet first is an experiment, not a requirement. A missing capability rating limits that experiment. The first candidate changes effort selection only for [ordinary choices](policy.md#decision-order). In those choices, it never switches models for price alone.

Keep the current classifier request, provider interfaces, subagent behavior, and data retention. New classifier fields and the episode cost exception are offline experiments, not inputs to this candidate. Defer automatic delegation, personalization, learned probabilities, a new report command, and removal of Table. Require separate evidence for each.

| Reader        | Document                                           |
| ------------- | -------------------------------------------------- |
| Policy author | [How to choose a route](policy.md)                 |
| Maintainer    | [Boundaries, state, and rollback](architecture.md) |
| Evaluator     | [Evidence and acceptance](evaluation.md)           |
| Delivery lead | [Dependencies and stop conditions](plan.md)        |

The [current routing guide](../../routing.md) describes the product today. The [benchmark report](../../reports/routing-benchmark.md) explains why the first experiment compares effort with a model switch.
