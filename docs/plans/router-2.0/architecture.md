# Boundaries, state, and rollback

[Design proposal](README.md) · [Decision order](policy.md) · [Test plan](evaluation.md)

Extend the existing Auto decision, not the host or the set of engines. Keep one plugin with zero runtime dependencies. The [current architecture](../../architecture.md) and [Auto engine](../../auto-engine.md) describe the baseline at `8999d187`.

## Selection

The baseline at `8999d187` did not have `autoPolicy`. The candidate implements this [profile setting](../../configuration.md#auto-policy). With no selection, Auto uses `classic`. For invalid values, report only the field name.

Apply `effort-first` only when the effective engine is `auto`. Do not add it to [project overrides](../../../lib/project-routing.mjs). A project can already select the engine. Show the effective engine and policy together. Use a dedicated profile for the trial so that a project cannot activate the candidate in a normal profile.

Keep Table, Shadow, and Auto without the field unchanged. A fourth engine duplicates the controls for startup, pins, and fallback. Replacement of Auto removes the control group and changes existing profiles.

## Decision contract

The core is the part that selects a route. Supporting code supplies evidence or applies the result. The host owns general services such as storage. The following boundaries are proposals, not new services.

```mermaid
flowchart LR
  H["Host hook"] -->|Facts| A["Auto adapter"]
  R["Offline replay"] -->|Simulated facts| P["Pure decision"]
  A <-->|Input and result| P
  A -->|Live decision| D["Decision record"]
  D --> U["UI model"]
  classDef core fill:#ecfdf5,stroke:#059669,color:#064e3b
  classDef store fill:#fff7ed,stroke:#ea580c,color:#431407
  class H,R,D store
  class A,P,U core
```

The hook commits live decisions. Replay uses its own copy of the result. Neither a proposal nor a displayed decision proves which model replied.

| Owner                                                                         | Contract                                                                                                                                      | What can change behind it                                                                                                      |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| [Hook](../../../hooks/native-router.mjs)                                      | Freeze the configured catalog and mode for the turn. Supply time, intent, engine limits, and observations. Commit state and send the request. | Host events, cancellation, network and storage. All functions that take `$` stay here.                                         |
| [Classifier adapters](../../../lib/classifier-apis.mjs)                       | Convert each protocol to [advice](../../../lib/classifier-contract.mjs). Keep new categories in synthetic fixtures only.                      | Provider format and prompt trials. No price, permission, or final route in advice.                                             |
| [Auto adapter](../../../lib/auto-route.mjs)                                   | Map the observed model, effort, holds, and history to the decision input. Save and restore temporary intent.                                  | Host identity, fallback and lifecycle. Keep the configured catalog separate from the mode table.                               |
| [Auto engine](../../../lib/auto-engine.mjs)                                   | Return demand, feasible pairs with exclusions, target, move, next state, and reasons.                                                         | Keep changing capability and move rules together. Do not duplicate them in replay or the hook.                                 |
| [Cost logic](../../../lib/cost.mjs)                                           | Return the next request estimate. In offline experiments, return a separate episode difference or unknown with a reason.                      | Rates, cache keys, reuse assumptions, and scenario bounds. Use [one price source](../../../lib/prices.mjs) with profile rates. |
| [Records](../../../lib/decisions.mjs) and [UI models](../../../lib/ui/model/) | Project a bounded snapshot for both renderers.                                                                                                | Labels and layout. Use [theme tokens](../../../lib/ui/tokens.mjs). Never write state during rendering.                         |

The engine and adapter share a changing model inside one package. Keep their calls local. Host and classifier protocols change independently. Pass only normalized facts across those boundaries. Stored traces outlive a release. Give them a versioned contract, not a copy of internal state.

### One transition

Use one pure transition for a start, applied review, or continuation. Inputs are the frozen configuration, previous state, event kind, nullable advice, intent, observed facts, effort limits, and time. Identical inputs must give identical results without changes to the inputs.

Connect `autoRoute`, `continueProposal`, the offline projection of `shadowProposal`, and [replay](../../../lib/replay.mjs) to that transition. Use a separate simulated state per policy. A one-step projection starts at the actual route and discards its proposed route history.

Two differences from the current code affect the design:

- The hook shares advice between Table and Shadow. A different classifier prompt can change the real request. Run new questions on isolated synthetic inputs only. Keep the original call count, timing path and advice in normal sessions.
- The hook can apply [effort limits](../../../lib/wire-effort.mjs) after selection. For the candidate, project each pair before ranking. Remove duplicates and exclude unsupported results. Make sure that the final pair still matches before dispatch.

If it differs, repeat eligibility once from the original state without another vote or classifier call. If still unstable, use the existing no-route path or refuse an excluded native request. Do not retry after cancellation or a lost state write. Never send the discarded pair.

## State transitions

These rules apply to the candidate. Classic keeps its selection policy. Both policies reject stale commands and preserve fallback ownership. Keep bounded state in the main loop, keyed by policy revision and history generation. Keep the existing demand, votes, holds, routed demand, and saved pin. Keep episode estimates offline. Do not add a history of predictions or new store reads on the request path.

| Event                                        | Required transition                                                                                                                                                                                                           |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First main decision                          | Use [startup eligibility](../../../test/auto-startup.test.mjs). A dispatched pin consumes it. A rejected reservation does not.                                                                                                       |
| Start or applied review                      | Advance demand once. Reject a stale session, turn, history prefix, intent or state version. A failed reservation leaves the command pending. Dispatch consumes only the matching command. A lost reply write cannot requeue it.                                                                   |
| Tool continuation                            | Reassess eligibility without a vote. Use the first request of this turn for a host effort hold.                                                                                                                               |
| Response                                     | Use [observed requests](../../../lib/route.mjs) for dwell. A model or effort change restarts it. Count physical model changes separately.                                                                                     |
| External fallback                            | Use the responding model. Mark substituted effort unknown. Preserve demand and recovery. Restore the fallback after a pin if necessary.                                                                                       |
| Compaction or rewind                         | Restart Auto demand and votes. Reset prefix and checkpoint evidence. The physical loop keeps the active route or pin, request dwell, model holds, and spent startup.                                                          |
| Clear or resume                              | Start a new history on clear. On resume, discard untrusted cursors. Treat ambiguous startup as spent and missing cache evidence as unknown. Model holds [do not survive resume](../../backlog/model-holds-lost-on-resume.md). |
| Reload, engine change, policy change, or off | Keep compatible state on reload only. Cancel stale work. Drop incompatible policy state without erasing valid physical observations. Manual control stops new automatic choices.                                              |

### Authorization and observation

A queued command belongs to a particular user action. Two pins to the same tier are different commands. A view is not proof that a command is still pending.

Keep the proposed decision local. Reserve the prior state so that a concurrent compaction or mode change cannot adopt a proposal. If the reservation fails, do not send the selected request. Never retry the rejected model through a native alias.

An authorized attempt is not a reply. Keep the attempted request separate from the responding model. A substitution does not establish the effort that ran. The host cannot commit session state and send a request in one atomic operation. Do not promise exactly-once delivery across a crash or loss of all state writes.

## Records and privacy

Keep the proposed target, selected pair, sent pair, and responding model distinct. Record the source of each observation. A sent effort does not prove provider behavior. Show the reason for a hold, exclusion, fallback, or unpriced comparison in the existing decision view. Keep the band brief. Do not label estimates as savings.

Reuse existing route fields and row limits. Add at most one policy tag and one reason code per decision row. Reject unknown codes on read. Keep numeric scenario details in the test report only. Metadata can identify a profile. Do not describe it as anonymous.

Exclude prompts, paths, commands, tool output, raw errors, and free-form classifier text from new records. The [classifier still receives clipped text](../../architecture.md#text-sent-to-a-classifier). Redaction can miss secrets. Do not expand its inputs, recipients, or retention.

Keep new measurements in isolated test records first. Do not extend user exports without separate approval. Keep [trace versions 1 to 3](../../../lib/replay-trace.mjs) readable. Append keys in [codec order](../../../lib/trace-codec.mjs) only. Version incompatible changes separately. Preserve existing size limits, expiry, deletion and explicit export.

## Rollback

If an invariant fails, stop the trial. Restore the prior profile and effective engine in a fresh session. Return Auto users to classic Auto, not to Table. Use Table as the reference for Table users. Off means manual operation.

Remove the trial field before use of an older binary. The [configuration reader](../../../lib/config.mjs) rejects unknown keys. Retain old records without conversion. Make sure that the effective project overrides, first request, and next continuation match the baseline.
