# Pure automatic routing engine

`lib/auto-engine.mjs` implements the [automatic routing design](plans/2026-11-16-auto-routing-design.md).
It has no I/O. Opt-in `routingEngine: "auto"` uses the stateful adapter `lib/auto-route.mjs` in the main-turn hook; the default table engine is unchanged. Shadow remains a one-step proposal and offline replay has its own state. Evaluation and default cutover remain pending.

## Inputs

All functions take one object. Pass the original validated config, including its catalog, cache settings and
base `policy`. Do not pass `applyMode(config, mode)`: per-mode policy patches belong to the table engine only.
The automatic mode changes only the capability requirement.

A route is `{ model: alias, effort: string | number | null }`. Generated candidates use only supported strings,
or `null` for a model with `efforts: []`. A real native incumbent with an unresolved null or finite numeric effort
is valid but has unknown capability. An unsupported explicit string is not silently clamped.
Capability comes only from `models[alias].capability[effort]`, or `capability.default` on a no-effort model.
If neither a declaration, a preset seed nor evidence rates a pair, its capability is unknown, not zero.
Anthropic preset seeds are user-derived policy judgments, not measured quality. See
[capability precedence](providers.md#where-a-models-capability-comes-from) and [Codex evidence](evidence.md#codex-model-coverage).

The facts object uses the existing controller shapes:

- `contextTokens`, `historyMeasured`, `hasImages`;
- `models`: cache key → `{ prefixTokens, lastAt, ... }`;
- `effort`: native session effort, and `lastRequest: { model, effort, tokens, outputTokens, ... }`;
- `ineligible`: model IDs excluded for this history;
- `dwellAllowed`: a separate boolean for physical downgrades, required even on a new task. Set it to
  `requests - switchedAt.requests >= config.policy.minDwellRequests`, using the actual route's last switch and
  request counter. At session start, before any request/switch exists, set it to true. Missing means false.
- `downAllowed`: the existing combined dwell/checkpoint fact, required in addition to `dwellAllowed` only on the
  same task; `midTurn`, `progress` and advice continuation identify that task. Off the same task no checkpoint
  is required. Upgrades, forced refits, escalation and explicit stronger mode/catalog moves bypass dwell.
- `failure: { signature, index }` or null. The same signature at a new index is a new occurrence.
  Re-reading the same occurrence does not escalate again. History reset must reset engine state.

Advice uses the existing `{ choice, probabilities, continuation, ... }` classifier shape, or null.
`now` is the caller's timestamp in milliseconds. `availableModels` and `nativeModel` use the existing
`isModelAllowed` semantics. Pass the active provider's cache configuration, including effort-cache separation.
If the host has resolved a configured model ID to a response ID, project those IDs into the supplied catalog
before assessing cache state, as the table controller's economic config does.

## Demand, target and move

| Export                  | Input                                                                                                                  | Output                                                                            |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `initialAutoState`      | `{ demand = 2, routedDemand = demand, cause = 'classifier' }`                                                          | Initial state                                                                     |
| `initialIncumbentState` | `{ config, incumbent, facts }`                                                                                         | Baseline demand with actual known incumbent capability as routed demand           |
| `advanceDemand`         | `{ config, state, advice = null, facts, pin = null, boundedExecute = false }`                                          | `{ raw, level, reason, headroom, escalated, state }`                              |
| `assessCandidates`      | `{ config, facts, now, incumbent, contextKnown = Number.isFinite(facts.contextTokens), availableModels, nativeModel }` | Candidate facts array                                                             |
| `selectTarget`          | `{ candidates, demand, mode = 'balanced', headroom = false, escalation = false }`                                      | `{ outcome, route, capability, requirement, estimate, reason, headroom, capped }` |
| `decideMove`            | `{ config, state, demandResult, target, candidates, advice = null, facts, now, changeCause = null, startup = false }`  | `{ move, route, reason, evidence, estimate, state }`                              |
| `proposeAutoRoute`      | Combined inputs above, using `incumbent` and optional `state`                                                          | `{ demand, candidates, target, move, state }`                                     |

The facade initializes missing state with `initialIncumbentState`. Raw demand starts at `config.baselineTier`;
routed demand starts at the actual incumbent's declared capability for its supported/resolved native effort.
Unknown capability, an unlisted model, or unresolved/unsupported effort conservatively keeps baseline routed
demand; it is never inferred from a route table, mode offset or a guessed effort. Runtime and replay use the
same initializer. `initialAutoState` remains available for callers supplying explicit state.
State includes integer `demand`, `turn`, `votes`, `holdUntilTurn`, `escalatedSignature`, `escalatedIndex`,
`headroom`, `demandCause`, `routedDemand` and `routeCause`.
`raw` is integer demand; `level` is effective demand after the noncumulative half-step bounded-execute discount.
The caller supplies `boundedExecute: true` only for an already accepted bounded execute/ops phase, never
for a goal label alone or verify/report phases. An escalation hold protects the raised demand.

Each candidate has `route`, `requestKey` (canonical physical identity), `capability` (number or null), `eligible`, `reasons`, `incumbent`, `selectable`,
`cache`, `coldWriteUsd` and `estimate`. The incumbent is assessed even if it left the catalog.
A native unresolved effort is included in normal target comparison so it wins equal estimates, but cannot be
nominated as a new non-incumbent route. Declared-below-demand candidates still precede an unknown incumbent.
On a no-effort model, numeric native effort and the generated null-effort candidate have the same request key.

All availability, context, image, effort and cold-write cash constraints run before fallback.
An invalid incumbent and no eligible candidate produce explicit `no-route`, never an invented native route.
Target outcomes are `meets-demand`, `declared-below-demand`, `cash-capped`, `unknown-only`, `incumbent` and
`no-route`.
`cash-capped` is a label on a `declared-below-demand` selection: some catalog or incumbent route declares enough
capability and fails the cash cap alone. `target.capped` names the cheapest such route by upper estimate; it is null
on every other outcome. The selected route, capability, estimate and moves are the same under both labels. A route
with any second reason, such as `context-full` or `held-out`, does not count.

Estimates are absolute next-turn `{ minUsd, maxUsd }` ranges: `cost.inputBounds` plus the last reply's output
length at `cost.ratesAt` prices. When `models.<alias>.outputScale.<effort>` is known for both the candidate and the
model and effort that produced the last reply (`lastRequest`, which after a one-turn pin is not the incumbent), the
output part is also multiplied by candidate scale / reply scale. The
[evidence overlay](providers.md#capability-evidence) is the only source of these scales. Without both of them,
including an unknown or numeric reply effort or a substituted model, the output part is unscaled and the estimate does
not depend on effort. The scale treats a benchmark's cost per task as output spend, so it is a rough proxy for output and
thinking volume, not a token forecast. Input and cache estimates and the switch taxes do not use it. A catalog with
scales for only some routes compares scaled with unscaled estimates.
The cheaper-move and downgrade economics of `decideMove` (`switchEconomics` and `downgradeTaxUsd` in `lib/cost.mjs`)
also stay unscaled: they price the difference in output rates over the last reply's length, the same for every effort.
Target selection can therefore rank a route cheaper by its scaled estimate while the move gate prices the switch
differently. With an automatic cache, the switch tax has no output part.
Selection uses the conservative `maxUsd` bound, then the incumbent, lower sufficient declared capability and
config order. The mode margin supplies headroom through the requirement, not a tie preference. Automatic prefix
caches have no assumed TTL or warm-cache exemption.
Switch gates use the existing route-to-route `switchingTaxUsd` and `downgradeTaxUsd` math.
These are conditional estimates, not expected costs or measured savings.

## State ownership

Shadow's demand state needs only `advanceDemand → assessCandidates → selectTarget`. Retain the returned demand state
and always assess the real incumbent/cache; do not retain a hypothetical target as route history.
Pass `escalation: demand.escalated` and `headroom: demand.headroom` to `selectTarget`. After either escalation or
pending-headroom selection, copy `target.headroom` back to the returned demand state's `headroom` field.
It is true only on exhausted escalation, permitting retry if a stronger candidate becomes eligible.
Target reasons are null, `escalation`, `escalation-unknown` (unknown capability) and `escalation-exhausted`.
A declared stronger eligible request precedes unknown alternatives; neither search can return the same physical
request via another alias. The facade performs this headroom feedback automatically.

Stateful replay/auto compares effective demand with `state.routedDemand`, not the previous turn's demand.
A physical move updates routed demand and route cause. A `same-route` selection instead accepts the current
effective demand (including zero) as routed demand without a switch: `move: false`, route cause, hold, votes
and failure markers remain unchanged. Canonically identical physical requests under different aliases count
as same-route. Pins, no-route, exhausted escalation and blocked moves do not adopt demand.
The facade returns accepted state in `result.state` and `result.move.state`; its demand-only state remains in
`result.demand.state`. A held proposal leaves routed demand and cause unchanged, so it remains pending.
Runtime and offline replay use the same `decideMove` transition.
`changeCause` is null, `mode` or `catalog`; it cannot relabel a demand change as an explicit configuration move.
The separate `startup` input defaults to false and must come from genuine per-history routing evidence,
never `state.turn === 0` or the physical request count. A first tier pin consumes eligibility even though its
demand state remains unchanged. Manual/off native requests do not consume it; their cache and dwell observations
still count normally. The loop persists `hasRoutedDecision` with the same state write as the routed decision,
including table decisions and pins. Reload, off/on, engine changes and compaction preserve it; a new session or
`/clear` new history starts false. Legacy unmarked histories with request, decision or auto-state evidence
conservatively count as consumed. This adds no configuration flag or state version.
Startup qualification uses the selector's existing `target.requirement`: effective demand after any accepted
bounded-execute discount plus the mode margin. It does not cancel that discount or invent an undiscounted floor.
Only a declared known incumbent below that requirement and a declared target meeting it can qualify; unknown
capability never grants startup evidence. After unchanged demand voting, qualifying startup movement takes
priority over classifier upgrade/downgrade movement and uses mass 1 through the same base-policy explicit-up
switch-tax gate. All candidate hard constraints and the cash cap still apply; this is not a forced move.
A blocked first decision consumes the chance, so there is no second-turn startup retry. For example, native
capability 0, baseline 1 and first low probability 0.57 can move with startup mass 1; the same probability on an
ordinary later demand upgrade still needs the unchanged classifier mass gate. Fresh micro advice that reduces
effective demand to 0 does not authorize startup when capability 0 already meets the resulting requirement.
Startup move reason and route cause are `startup`, not `mode`. Replay compares accepted automatic mode/catalog
evidence rather than treating table-only pin config snapshots as catalog edits; genuine edits survive pins.
The live adapter and replay fingerprint the actual allowed configured aliases, including native `default` resolution.
An allowlist expansion is catalog evidence; reordering it, cache warmth and routine response-ID resolution are not.

A strongly supported lower tier needs only one downgrade vote at a new goal with low continuation probability, or at a report phase after a verified checkpoint. Both require an accepted activity on a new, non-progress turn. Dwell, switch economics and failure holds still apply; a tool step or a weak classification is not a reset.

Profile `autoUse` rules constrain physical candidates, including the incumbent and tier pins, using the actual routing mode rather than the pin’s threshold mode. Shadow records `mode-excluded` for a blocked candidate; replay stops instead of pricing follow-on requests if auto would have declined the intercepted native request.

Tier pins accept a tier string or integer 0..3. They are one-turn overrides: no mode margin and no move gates,
but normal candidate constraints, outcome precedence and incumbent ties. The facade returns the pinned route
with `move: false`, reason `pinned` and unchanged state. The caller resumes the pre-pin incumbent and state on
the next unpinned turn. With the lower-level API, pass `mode: 'balanced'` to `selectTarget` for a pinned demand.
Exact model/effort pins remain the controller's separate responsibility.

An observed native fallback records `incumbentOrigin: 'external-fallback'` and rebases the physical incumbent without
resetting demand, votes, hold or routed demand. Substituted effort remains unknown. The current turn stays native;
on the next turn, `decideMove` takes `incumbentOrigin` and permits `reentry` to a different eligible target without
mass, dwell or payback gates. Hard constraints and the cash cap still apply. Re-entry sets routed demand and cause
`reentry`, retaining the escalation hold; an equal physical target accepts current effective demand and clears
origin without changing route cause or counting a switch. Pinned fallbacks retain normal state and
apply the physical fallback provenance after restoring the pin. Replay counts external requests separately.

### Shadow rows

The table's recorded route has passed its move gates, while a shadow target has passed none. For comparison, each
shadow row also records one counterfactual `decideMove` (`counterfactualMove`): what live auto would serve this turn if
its incumbent were the table's running route. It takes the shadow demand result and target, the assessed candidates,
and the facts and holds the live adapter builds (`liveEvidence`, with `dwellAllowed` from the table's switches). Its
routed demand is the incumbent's declared capability at its effective effort, else the demand state's own
`routedDemand`, which only a fresh state holds. The returned state is dropped.

| Row field (`alt`) | Meaning |
| ----------------- | ------- |
| `serve`           | The route live auto would serve, `alias@effort`: the target on a move, else the incumbent; absent when it would serve none or `move` is `unavailable` |
| `move`            | The `decideMove` reason; `pinned` for a tier pin, which serves its target; `unavailable` on a keyword turn (shadow demand does not model keywords) or when no routed demand is known |
| `incumbentCap`    | The incumbent's declared capability; absent when unknown |
| `blocked`         | Up to 3 candidates declared capable of the requirement but excluded, cheapest estimate first: `{ route, reasons }` with the candidate reasons, such as `cash-cap` or `context-full`; absent when there are none |
| `profile`         | The provider name (at most 24 characters) and a hash of the configured model aliases and IDs, with no path; profiles of one provider with the same models share it |

Limits: each row starts from the table's route, so it is one step and not an auto session. Routed demand is the
incumbent's capability, where a live session keeps the demand it accepted at its last move. Shadow tracks no mode or
catalog change (a stronger candidate at unchanged demand reads `no-evidence`), no re-entry after a native fallback and
no activity retained from earlier turns.

## Reloads

Before routing after a Mod reload without `session.start`, the hook lazily loads and validates the selected
provider profile and project mode. Constructor defaults never choose a main-turn route. A failed load marks
routing unavailable and passes the native request unchanged, without resetting persisted auto state to table.
A real repeated `session.start` invalidates old turn-config and classifier/review jobs before using the reloaded
profile. Compatible persisted automatic state survives; an actual engine change resets incompatible engine state.
Lazy profile loading is not a fresh-session signal: shadow recording remains explicitly incomplete mid-session.

## Checks

Run `node --test test/auto-engine.test.mjs` for the design's §5.4 invariants and §3.3 move-evidence cases.
The tests also cover failure occurrence deduplication, raw/effective demand, pins, native efforts, cache semantics,
range/cash/context boundaries and a capability-monotonicity matrix across sparse catalogs and differing prices.
No paid API calls or classifier calls are needed.
