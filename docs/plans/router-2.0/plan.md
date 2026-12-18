# Dependencies and stop conditions

[Decision brief](README.md) · [Contracts](architecture.md) · [Rules](policy.md) · [Acceptance](evaluation.md)

The candidate implements M1 through M5 with the limits below. The [loopback test](../../evaluation.md#provider-checks) uses synthetic answers. It does not replace the M6 trial or authorize a release.

```mermaid
flowchart LR
  A["M0<br/>Design"] --> B["M1<br/>Offline controls"]
  B --> C["M2<br/>Shadow signals"]
  B --> D["M3<br/>Cost scenarios"]
  C --> E["M4<br/>Candidate"]
  D --> E
  E --> F["M5<br/>Explanations"]
  F --> G["M6<br/>Independent trial"]
  classDef core fill:#ecfdf5,stroke:#059669,color:#064e3b
  classDef ext fill:#eef2ff,stroke:#6366f1,color:#1e1b4b
  class A,B,C,D,E,F core
  class G ext
```

## M0: agree on the design

The design lead reconciles the reports, checks the code, and submits the combined proposal to an independent reviewer. Resolve design blockers before the owner selects scope. Record any unresolved measurement limits. Stop for approval before implementation.

## M1: establish controls

The test lead owns the offline comparison. The evaluator owns the hidden material. Start only after M0 approval.

1. Record baseline requests and state transitions for Table, Shadow, and classic Auto. Use synthetic profiles with and without ratings.
2. Define the [transition inputs](architecture.md#one-transition) and fixtures for missing evidence. Make Table fidelity failures block comparisons.
3. Build separate controls for a fixed capable model and effort changes on one model. Disable classification for the fixed control. Confirm zero calls or account for them and flag the deviation.
4. Freeze the independent evaluation split before tuning. Record only its protocol and digest in the development workspace.

Exit when the harness detects an intentional mismatch, missing usage, a failed grade, and an invalid comparison. Stop tuning if no independent evaluator can protect the split.

## M2 and M3: work in parallel after M1

| Owner               | Work                                                                                                                                                                            | Exit evidence                                                                                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Classifier lead, M2 | Use isolated synthetic advice. Compare the current fields with operation, then duration and remaining work, one change at a time. Test identical topics with different actions. | Report changed decisions, false escalations, missed risks, and unknown rates. Prove no change to the serving request or shared classifier call.                                 |
| Cost lead, M3       | Compare stay, effort, switch, and return at 1, 3, 6, 10, and 20 requests away. Vary time and next context independently.                                                        | Reconcile the [cost cases](evaluation.md#offline-acceptance) against hand calculations. Report sensitivity to output, prefix reuse, and rework. Keep unsupported cases unknown. |

The [signal tests](../../../test/effort-signals.test.mjs) compare the effect of a synthetic operation label on startup. For duration and remaining work, they show only that the extra fields do not affect live decisions. Separate projections for those fields remain open.

Synthetic advice tests the decision, not classifier accuracy. Keep new fields and optional price switches out of M4 even if simulations look favorable. Report unsupported costs as unknown. Both experiments can give negative results without blocking M4.

## M4: integrate the candidate

The routing lead owns the join. Use the fixed M1 contract. Convert M2 and M3 failure cases to regression tests. Keep the live classifier contract unchanged.

1. Implement the [ordinary effort choice](policy.md#select-effort). Compare decisions with the two one-model controls. Keep the existing protection for necessary moves.
2. Connect the same transition to replay and the main adapter. Test the [state transitions](architecture.md#state-transitions) and the final request.
3. Add the profile selector only for isolated trials. Test classic equivalence, project precedence, stale state, and rollback.

Require all offline invariants. Do not assume Sonnet ratings. The [built-in catalog](../../../lib/config.mjs) supplies none for Sonnet. Freeze explicit trial ratings with their source or exclude that comparison. No calibration on hidden outcomes.

## M5: explain the result

The UI lead uses the M4 decision snapshot. Show the effective policy, action, reason, and unknowns on both surfaces. Keep proposals separate from actual replies. Compare the displayed pair with the request after an effort hold and after fallback.

Require privacy tests, unchanged storage budgets, and approval of any intended golden changes. Stop if a display implies measured savings or a provider effort that the evidence cannot establish.

## M6: validate in isolation

The evaluator owns the frozen candidate and [trial protocol](evaluation.md#independent-trial). The integration lead must first prove [isolation](../paired-benchmark.md#full-paired-run-isolation). Use one identified checkout plugin, an isolated profile, and an approved implicit authentication interface. Never copy credentials or edit real profiles.

Require a separate owner decision before any Claude session. Test a synthetic loopback first. Prove engine selection, host compatibility, cleanup after interruption, and separation from machine policy. A temporary home directory alone does not prove isolation.

Before paid work, obtain personal-only approval for providers, outbound data, classifier, request and token limits, cash, quota, and time. Reserve the full allowed cost before each unit of work. Stop on missing prices, uncertain provenance, a breached limit, or an incomplete record. Do not retry outside the reservation.

Run a small authorized smoke before the paired trial. Compare the single M4 candidate with its controls. Report incomplete cells and the [decision rule](evaluation.md#decision-rule) outcome. Do not promote the policy on replay evidence.

## Integration and recovery

Use one branch per small change and one writer per worktree. Integrate the M1 contracts first. Keep M2 in classifier tests and M3 in cost logic. Let M4 own shared hook changes. Separate the policy, adapter, selector, and UI reviews.

Use [project checks](../../../CONTRIBUTING.md#set-up-and-commands) for each affected layer. Require floor and host evidence before live use. If a gate fails, keep the previous accepted stage and [restore the prior configuration](architecture.md#rollback). Obtain separate approvals for breaking changes, defaults, publication, and release.
