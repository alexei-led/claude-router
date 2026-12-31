# Auto engine

This page is for contributors who change the `auto` engine. It covers how the engine ranks routes, when it moves and what it stores.

- `lib/auto-engine.mjs` is the pure engine: demand, then target, then move. It has no I/O and no module state.
- `lib/auto-route.mjs` is the stateful adapter for main turns. The `table` engine never enters it.
- [Routing](routing.md#engines) explains the three engines to users. [Configuration](configuration.md#routing-engine) owns the presets and tuning.

## Inputs

The engine reads the configured catalog, never the table that a routing mode rewrites. `cost` and `quality` act as presets on the target. Their `policy` patches belong to the `table` engine.

A route is `{ model: alias, effort }`. The effort is a supported level, a number that Claude Code set, or `null`.

| Input | Content | If it is missing |
| --- | --- | --- |
| `advice` | The classifier's tier, probabilities, continuation, activity and phase | Demand stays |
| `models.<alias>.capability` | A level from 0 to 3 in half steps, per effort, and optionally per activity | The pair is unrated, not zero |
| `activity` | The capability column: the accepted activity of this task | The `default` column |
| `facts.contextTokens` | The larger of the last usage and the local estimate | Smaller windows are excluded |
| `facts.models` | The observed cached prefix per cache key | The cache state is `unknown` |
| `facts.failure` | A repeated tool error: signature and message index | No escalation |
| `facts.dwellAllowed` | `minDwellRequests` requests passed since the last switch | A cheaper move waits |
| `facts.downAllowed` | Dwell plus a [checkpoint](routing.md#changes-during-a-task) since the last switch | A cheaper move on the same task waits, except on an expired cache (`facts.editsOpen`) |
| `facts.editsOpen` | The turn before changed files, started an agent or ran a check, and no check passed since | An expired cache does not lift the wait |
| `facts.planPressure` | The [plan accounts near their limit](configuration.md#plan-accounts-near-their-limit), 85% or more | No pressure |
| `facts.planFull` | The accounts with a [used-up limit](configuration.md#plan-accounts-near-their-limit) | No move skips the dwell |
| `facts.checkpointed` | The checkpoint alone, without the dwell | Read only for a move off a full account |
| `held` | Model IDs that an API failure holds out | Nothing is held |
| `availableModels`, `nativeModel` | Claude Code's model list and the session model | Every model is allowed |

[Evidence](evidence.md#where-a-capability-comes-from) explains where a capability comes from.

### Cost estimates

Each candidate gets a range for the next turn: `{ minUsd, maxUsd }`.

- Input: the cache bounds from `inputBounds` in `lib/cost.mjs`.
- Output: the last reply's length at the candidate's output price.
- If the evidence overlay gives `outputScale` for both the candidate and the last reply, the output part is multiplied by their ratio. It is a rough proxy for thinking volume.
- The move gates use the unscaled prices. A target can look cheaper than its move gate says.

These are list-price estimates, not expected costs.

## Demand, target and move

```mermaid
flowchart TD
  A["Advice or<br/>repeated failure"] --> D["Demand<br/>level 0 to 3"]
  D --> Q["Requirement<br/>demand plus mode margin"]
  C["Every model<br/>and effort"] --> H{{"Hard<br/>constraints"}}
  H -->|"fails one"| X["Excluded,<br/>with reasons"]
  H -->|"passes"| T["Target<br/>cheapest qualified route"]
  Q --> T
  T --> S{{"Same request<br/>as now?"}}
  S -->|"yes"| K["same-route<br/>accept or keep demand pending"]
  S -->|"no"| G{{"Move gates"}}
  G -->|"blocked"| W["Keep the route<br/>demand stays pending"]
  G -->|"pass"| M["Move<br/>to the target"]
  classDef core fill:#ecfdf5,stroke:#059669,color:#064e3b
  classDef stay fill:#f1f5f9,stroke:#64748b,color:#0f172a
  class D,Q,T,M core
  class X,K,W stay
```

A target is not a move. `proposeAutoRoute` runs the three steps. The live adapter and the offline replay call the same functions.

### Demand adjustments

`advanceDemand` changes the stored demand at a turn start and at each applied review. The first rule that matches wins.

| Reason | Condition | Demand becomes |
| --- | --- | --- |
| `pinned` | A tier pin or a prompt keyword | The pinned tier, for this turn only |
| `escalation` | A repeated failure that is new | One level up. Votes clear and a hold starts |
| `hold` | `escalationHoldTurns` still runs | Unchanged |
| `no-advice`, `uncertain` | No usable tier answer | Unchanged |
| `jump` | The answer is two or more levels up, with `jumpConfidence` | The answer |
| `upgrade` | `upgradeVotes` in a row, with `upgradeBase` mass above | The answer |
| `downgrade` | `downgradeVotes` in a row, with `downgradeMass` at or below | The lowest level that passes |
| `upgrade-pending`, `downgrade-pending` | The answer differs but does not pass | Unchanged |
| `same-demand` | The answer agrees | Unchanged |

Two cases need only one vote:

- The history has no measured reply yet.
- The answer is a clear step down, and the work changes hands. Either the prompt starts a new goal (continuation at most `1 - continuationMass`), or the phase is `report` after a checkpoint. It needs an accepted activity, `downgradeMass` on the answer itself and no repeated failure. Reviews and progress turns do not qualify.

An accepted `execute` phase lowers the effective demand by half a level. The discount does not accumulate. It does not apply during a hold, after an escalation or with pending headroom.

**Headroom.** A new failure at demand 3 sets `headroom`. The target search then looks for a stronger route than the current one. If none exists, the flag stays so that a later turn can try again.

### Hard constraints

`assessCandidates` checks every model and effort, and the current route even if it left the catalog. One reason excludes the route. The **Candidates** list on the Now tab shows these names.

| Reason | The route is excluded because |
| --- | --- |
| `model-missing` | Its alias is not in the catalog |
| `effort-unsupported` | The model does not list the effort, or effort-first cannot send it on this step |
| `history-incompatible` | It crosses a `requiresOwnHistory` boundary |
| `unavailable` | `availableModels` blocks it, or a request exceeded its window in this history |
| `mode-excluded` | `autoUse` forbids the model in this mode |
| `held-out` | An API failure holds the model or its account |
| `context-full` | The context fills more than 80% of its window |
| `context-unknown` | The context is not measured, and its window is smaller than the current one |
| `images` | The conversation has images, and the model cannot read them |
| `cash-cap` | It bills credits, and the cold write exceeds `cashCapUsd`: the whole prompt without a warm cache, or what a [keep-warm ping](configuration.md#keeping-the-cache-warm) did not renew, once that part expired |

A Now tab row reads `model@effort · capability · billing · labels`. The labels are `target`, `incumbent`, the reasons above and `not auto-picked`, or `eligible`. An unrated route shows `unrated`. The list holds at most eight routes and counts the rest.

### Target

`selectTarget` picks from the routes that pass, less [what Router never picks by itself](routing.md#what-router-never-picks-by-itself): first Fable, then `max` outside GLM, Kimi, DeepSeek and MiniMax. A pair that a written route names, under any alias of the model, and the current route stay. A filter that would leave nothing but what it removes is not applied. These are not hard constraints: **Candidates** lists such a route with the label `not auto-picked`. The requirement is the effective demand plus the mode margin, kept between 0 and 3. The margin is `-costDiscount` in `cost`, 0 in `balanced` and +0.5 in `quality`. A tier pin has no margin.

| Outcome | Selected route |
| --- | --- |
| `meets-demand` | Cheapest route at or above the requirement, unless [effort-first](#effort-first) selects a different pair |
| `declared-below-demand` | Cheapest route at the highest capability available |
| `cash-capped` | The same route as `declared-below-demand`. A sufficient route failed only `cash-cap` |
| `unknown-only` | Cheapest unrated route, because no rated route passes. An escalation leaves out [steps down](#unrated-routes-on-an-escalation). Also [a held model's stand-in](#a-held-model) |
| `incumbent` | The current route, because nothing else passes |
| `no-route` | None |

"Cheapest" compares `maxUsd`. On a tie the current route wins, then the lower capability, then config order. A profile should not list two builds of one model at the same price, because an equal estimate goes to the weaker build. With an explicit cache, a route whose cache is not warm has its cold write in `maxUsd`.

A target reason says what narrowed the choice:

| Target reason | Meaning |
| --- | --- |
| `prefer-plan` | Plan and credit routes qualify, and the plan wins |
| `plan-pressure` | A plan route on an account near its limit gives way to one on another account. With none left, `balanced` uses credits |
| `credit-gap` | `balanced`, demand 2 or more: credits buy `balancedCreditGap` more capability |
| `quality-headroom` | `quality`, demand 2 or more: routes with `qualityHeadroom` to spare win. At demand 3, one [effort step](#quality-at-the-top-of-the-scale) instead |
| `plan-equivalent` | `balanced`, below demand: a plan route replaces a credit route that is no stronger on any activity and no cheaper |
| `escalation` | Only routes stronger than the current one compete |
| `escalation-unknown` | No stronger rated route exists, so an unrated one that is not a [step down](#unrated-routes-on-an-escalation) is tried |
| `escalation-exhausted` | No such route is left, so the current one stays |

#### Quality at the top of the scale

Ratings stop at 3, so at demand 3 no route can have headroom. `quality` then takes the chosen route's model one listed effort above its lowest adequate one, if that pair is eligible and also rated 3. For example, with Sol medium, high and xhigh all rated 3, `balanced` serves Sol medium and `quality` serves Sol high.

- Only demand 3 itself gets the step. Demand 2.5, for example a hard turn with the `execute` discount, does not get it, although `quality` raises its requirement to 3 too.
- The step counts from the lowest adequate effort, not from the running one, so it stays the same from turn to turn. An effort that already runs above the step can stay.
- It never enters `max`, except on GLM, Kimi, DeepSeek and MiniMax models, where `max` is [the ordinary level after `high`](routing.md#what-router-never-picks-by-itself). It never raises Fable. Both hold even if you wrote such a route for another tier. It never skips an effort that is unrated or rated lower.
- It is off when `qualityHeadroom` is 0, on a plan account near its limit, with a tier pin and during an escalation.
- A move from the lower effort uses the gates of a preference (step 12 of [Move reasons](#move-reasons)).

#### A held model

A hold can leave no rated route that meets the requirement, and unrated efforts tie. Then, outside an escalation, Auto compares model `strength`. If an unrated model is stronger than the model of every remaining rated route, the target is that model, at the effort the requirement reads as (`low`, `medium`, `high`, `xhigh`) or the nearest lower one it lists. The outcome is `unknown-only`: the route never counts as meeting the demand. Otherwise, and when a rated model declares no `strength`, the highest rated route stands.

A move away from a held model accepts the stand-in's demand, so no later turn at that demand would move back. The state therefore lists the models holds took away (`displaced`, model ids). At the first turn start that can run one of them again, the classic target decides, not effort-first. If that target is one of them, the move is `reentry`, without demand votes, and its id leaves the list. A model that is still held stays listed, also over a compaction, a pinned turn and an answer from a Claude Code fallback; an upgrade, a downgrade or a change of mode or engine clears the list. Later steps of a turn never make this return.

The list is dropped when any other move than `forced` or this return is accepted, and on a mode change. A tier pin or a keyword lasts one turn and keeps it. A model that is running again leaves it, so a later effort change goes through the usual gates.

#### Unrated routes on an escalation

An escalation never takes an unrated destination whose model has a lower `strength` or whose effort is lower. Without a rating, nothing shows that a stronger model at a lower effort is stronger than the current route.

From an unrated route, a rated destination must meet the demand. It cannot have lower `strength` on a different model or lower effort on the same model. A rated route on a stronger model can still use a lower effort. A missing `strength` or effort rules nothing out.

### Effort first

The optional [Auto policy](configuration.md#auto-policy) changes target selection, not demand or move thresholds. On a tool step, it excludes efforts that [Claude Code cannot send](../lib/wire-effort.mjs) before it compares candidates.

The classic target wins on startup, pins, keywords, explicit mode or catalog changes, forced moves, external reentry, escalation, and recovery. Payment and quality preferences also take priority. An unrated current pair or a shortage of rated candidates keeps the classic fallback.

For ordinary work, Auto compares the qualified pairs on the current physical model:

- If the current pair falls short, try the lowest adequate effort. If none qualifies, keep the classic target.
- If demand fell below the last accepted demand, try the lowest adequate effort. Keep the current pair if an effort change risks cache loss.
- Otherwise keep the adequate pair.

Without usable advice, keep an adequate current pair. If it falls short, use the classic target. The [classifier outage rules](architecture.md#classifier-failures) still apply.

A held tool step can hide the target of an explicit mode or catalog change. That choice stays pending until Router can compare the alternatives without the hold.

It can also hide a lower effort. If Auto voted for a lower demand and a rated lower effort of the current model would meet it, the step keeps the request but does not accept the new demand. The drop stays pending, so a later turn can send the lower effort after the usual move rules.

A voted drop in demand that waits for a move gate is settled only by evidence. A missing or uncertain answer, or an escalation hold that takes no vote, keeps the drop pending on the same route. So does a reentry after a fallback that does not lower the effort. Without a voted drop, such as after a failed first answer, Auto accepts the current demand.

A different target gets the reason `effort-first`. The move rules below still decide if it runs. Shadow continues to compare Table with classic Auto.

### Goal first

The experimental `goal-first` policy uses [effort first](#effort-first) with one exception. At the first routed decision in balanced mode, it tests a requirement of 2.5 instead of 2 when all of these conditions hold:

- The classifier chooses `medium` with at least `policy.upgradeBase` probability. Auto accepts demand 2.
- Activity routing is on. The accepted goal is `code` and the phase is `reason`. Each answer must meet `policy.activityMass`.
- Auto would keep the current model and effort, rated 2. No control, payment preference, recovery, hold or explicit configuration change takes priority.
- A higher eligible effort under the same model key has a rating of at least 2.5. Auto takes the lowest such effort.

The target reason is `goal-first`. The normal startup move rule still applies. The extra half-step does not change votes or accepted demand. A progress notification, tool step, or missing rating cannot trigger the exception. This is a hypothesis about code reasoning, not a measurement of task difficulty. In the [live Go pilot](reports/router-2-go-pilot.md), no classifier answer met these conditions. The policy does not add a classifier question or predict how much work remains.

### Session routing

The experimental `session` policy builds on effort-first, not goal-first. Table and classic Auto keep their behavior. Use a dedicated [profile](configuration.md#auto-policy). The policy applies to routed main requests, not the agent-spawn model or a session with routing off.

| Mode | Easy Claude start | Requirement before clamping | Hard Claude limit |
| --- | --- | --- | --- |
| Cost | Haiku 5.5 high | Demand minus `costDiscount` (0.5 by default) | No Opus or Fable. Haiku and Sonnet through xhigh only |
| Balanced | Sonnet 5.6 low | Demand | No extra limit |
| Quality | Sonnet 5.6 high | Demand plus 0.5, then the quality headroom preference | No limit beyond [the ones for every mode](routing.md#what-router-never-picks-by-itself) |

The start is a preference inside the already qualified pool. It applies only to the first routed request in a fresh, Claude-only catalog with an accepted `micro` or `low` answer at or above `upgradeBase`. Hard tasks skip it. A manual prefix, progress report, wire hold, explicit change, pin, recovery, payment preference or missing rating cannot force a discovery choice. Other catalogs use their own eligible routes and prices.

After a confirmed discovery reply the next ordinary prompt can raise demand with one vote if at most three main requests have run. It still needs sufficient probability and must pass the move gates. The opportunity does not renew. No extra classifier calls are made. A tool step does not vote. The new rule never accelerates a downgrade.

A tier pin is a demand, not a model name. In Cost a requested override that cannot be met is refused rather than silently weakened. Cost checks model aliases and the final outgoing request, including fallback. For ordinary work the existing shortfall outcomes still apply. Unknown is not a passing rating.

**Candidates** shows recent median response times when available. Timings are session-local, not a forecast. Each group matches the provider, actual model, effort, activity, power-of-two input and output token bands and cache band (no read, partial, or at least 80% read). It needs three comparable successful replies in the last hour. At most nine samples per group and 24 groups remain in memory. The hook excludes overlapping main requests, substitutions and manual overrides. The measurements neither send exploratory calls nor change a live decision.

The [early return simulation](../experiments/adaptive/return-window.mjs) tests one, six, seven, eight, nine and twenty requests away. Live routing keeps its usual votes, dwell and checkpoint requirements. Router does not initiate compaction.

### Episode routing

The experimental `episode` policy extends [session routing](#session-routing). It does not change existing profiles. The first easy request can also qualify on the **combined** probability of micro and low if the chosen pair meets the mode-adjusted low requirement. A confident single-label launch is unchanged. The policy adds no classifier question.

A confirmed main reply establishes a working model. A cross-model upgrade or escalation starts an excursion. The router remembers the prior model ID and output count, the responding model, the peak demand and the request cursor. No prompt or tool text enters that record. A second user request with both tier and demand at least as high makes the stronger model the new worker. A tool continuation is not a new user request. A manual switch, compaction, fallback, pin, missing reply or version change cannot grant a return.

After a demand drop, Auto still tries an adequate effort on the current model. If demand rises above the last accepted level, Auto evaluates the upgrade instead of proposing a return. It can nominate the worker instead only after dwell, a fresh successful verification command, sufficient votes and downgrade probability. An activity shortcut such as a read-only turn is not enough. A new edit invalidates a check. No optional return during a hold, review, tool step, progress update, payment preference or recovery. Both models must remain eligible, rated and in the same billing class. At 75% of either context window, or with unknown context, the return waits. This is a pressure guard, not a prediction of when the host will compact. Router does not initiate compaction.

The [cost model](../lib/episode-cost.mjs) compares the worker with both the current and the proposed same-model efforts. The assumed horizon is `downgradeHorizonTurns` main requests, bounded to 1–64. Context and rates stay fixed. The output scenario uses the smaller of the last observed output lengths on the two models. It also checks short work, an unproved prefix, no useful output, later cache expiry and a cold switch back to the stronger model. A write is charged once per miss. Each scenario must beat staying by more than $0.000001. Unknown prices, automatic caches, ambiguous evidence or a tie cannot authorize a return. At the [Stage 6 prices](reports/stage7-episode.md), the short miss plus cold re-entry test rules out an Opus-to-Sonnet return with explicit caching at any positive context size. A return is possible under different economics, such as a provider without caching. Do not disable cache accounting to force a move. Timing is displayed, not used to authorize a switch.

An actual return has move reason `episode-return`. A target with reason `episode` is not evidence that a return ran. The same selection logic runs in candidate replay with an effective Session or Episode catalog and verified model identities. A recorded tool path cannot establish how a different model answers.

### One effort step before switching

When you select **Auto**, Balanced can try a higher effort on the current model for one hard coding turn. The diagnostic reason is `effort-step`. This is a step toward the chosen target, not a new policy. Router never resends a prompt.

- The classifier must confidently raise demand to high for producing code. The current model must be confirmed Sonnet 5.6 at low, medium or high. The normal upgrade must already qualify for Opus 5.6 high or xhigh.
- Both routes must be on the plan. Sonnet xhigh must be eligible, cost less at the upper estimate and rate 2.5 for code. The [bundled rating](plans/router-2.0/rating-sources.md#anthropic-preset) of 1.5 does **not** qualify. The [development screen](plans/router-2.0/stage8-screen.md) uses a separate explicit rating, not a new default.
- The step does not apply on startup, direct reasoning or debugging requests, near the context limit, while the running route's account is near its limit, or during recovery. Quality does not take this step. Cost keeps its hard exclusions.
- Demand and the Opus target stay at 3. The accepted level is only 2.5. An ordinary tool continuation keeps the eligible trial route. A fresh review, repeated failure or hard prompts that together pass the [bar](#move-reasons) can take the stronger model. A later drop and new rise in demand can qualify again.

The [retry calculation](reports/stage8-contrast.md) shows why the time to a correct result matters. It supplies no measured probability of success.

### Move reasons

`decideMove` compares the target with the current route. The table is in evaluation order.

| Step | Case | Moves with | Stays with |
| --- | --- | --- | --- |
| 1 | No eligible target | | `no-route` |
| 2 | Claude Code's fallback ran last turn | `reentry` | `same-route` |
| 3 | The current route fails a constraint | `forced` | |
| 4 | Escalation found no route to try | | `escalation-exhausted` |
| 5 | The target is the same request | | `same-route` |
| 6 | Escalation or headroom | `escalation`, `escalation-unknown` | |
| 7 | A [hold ended](#a-held-model), and the target is a model a hold took away | `reentry` | `upgrade-pending` |
| 8 | First routed decision of the history | `startup` | `upgrade-pending` |
| 9 | Demand is above the routed demand | `upgrade` or [`effort-step`](#one-effort-step-before-switching) | `upgrade-pending` |
| 10 | Demand is below the routed demand | `downgrade` | `downgrade-pending`, `dwell-held`, `downgrade-held` |
| 11 | The mode or catalog changed, and the target is stronger | `explicit-up` | `upgrade-pending` |
| 12 | A payment or headroom preference | `prefer-plan`, `plan-pressure`, `credit-gap`, `quality-headroom` | `hold`, `dwell-held`, `downgrade-held`, `upgrade-pending` |
| 13 | The target is stronger at the same demand | | `no-evidence` |
| 14 | The target is cheaper at the same demand | `cheaper` | `hold`, `dwell-held`, `downgrade-held`, `economics-pending` |
| 15 | Anything else | | `no-evidence` |
| 16 | Steps 10 to 15 stay, and the current route falls short | `upgrade` | `upgrade-pending` |

- Steps 7, 8, 9, 11 and 16, and the two capability preferences in step 12, need a probability above a bar. The bar rises with the cache cost of the switch ([Cache and cost](architecture.md#cache-and-cost)). Steps 7, 8, 11 and 12 use probability 1.
- In `effort-first`, `goal-first`, `session` and `episode`, steps 9 and 16 add up answers that stay below the bar. Each answer in a row that gives at least `upgradeBase` to the levels above the routed demand, or above the rating of a route that falls short, multiplies the remaining doubt: two answers at 84% count as 97%. The bar and the hard constraints do not change, so one answer alone still has to pass it. A tool step does not count the same answer again. A failed or uncertain answer neither adds nor clears. A usable answer below `upgradeBase`, or a move, clears the count. An answer counted above one level does not count for a higher one. A pinned or keyword turn freezes the count, as it freezes the votes. `classic` uses only the current answer.
- Step 8 needs a rated target that meets the requirement. The current route must be rated below it, or a preference must apply. A blocked start is not tried again.
- Steps 2, 3 and 6 skip the switching gates. The hard constraints still apply.
- Step 16 applies to a stronger target when the running route is rated below the requirement: the kind of work changed, a drop still waits, or a stand-in runs. It needs `upgradeVotes` answers in a row at that demand or above. In the effort-first policies, a tool step that can send the stronger model only at a higher effort than it needs leaves the move to the next turn. In `classic` the model moves at once, and the effort follows on the next turn.
- In steps 11 and 13, a pair with only one rated route also counts as stronger.
- `dwell-held` applies to any cheaper move. `downgrade-held` applies only on the same task, and not to a prompt that starts on an expired explicit cache, targets a cheaper route of the same capability and has no open edits ([Changes during a task](routing.md#changes-during-a-task)). Its switch tax leaves out the rewrite that staying would pay too. A move off an account in `facts.planFull` to a route that is not on one skips the dwell, whatever names it (`plan-pressure`, `credit-gap` or a cheaper demand); on the same task it still needs the checkpoint, with that one exception.
- `same-route` accepts the new demand. In effort-first policies, a voted drop stays pending [without evidence for it](#effort-first), or if a tool step cannot send an adequate lower effort.

The decision's `reason` is the move reason, with three exceptions. A keyword turn names the keyword. `no-route-native` means that no route passed, so the request goes out as Claude Code built it. `history-incompatible` means that the history boundary alone blocked a pin or keyword.

If `autoUse` also excludes that native request, the step returns `No eligible model: this routing mode excludes the requested model.` and sends nothing.

### Consultant on escalation

The [consultant](architecture.md#consultant) runs after Auto chooses a route. At prompt submission, a move to a stronger model can qualify. At the repeated-failure threshold, a move to a stronger model for `escalation` or `escalation-unknown` can qualify. An effort increase alone or a forced move does not qualify.

The consultant does not change Auto's demand or vote rules. See the [consultation outcomes](architecture.md#outcomes-and-records) for what happens when advice is not used.

### Pins, keywords and later steps

- **Pin.** The turn runs the pinned tier's target. The route and the demand state from before the pin return on the next turn.
- **Keyword.** The turn runs as a pin to the tier that the keyword picks, but it keeps the mode margin and the activity. An effort keyword moves only the effort sent, and only to an eligible route.
- **Later steps.** Each step checks the candidates again with the same demand and adds no vote. Observed edits or commands set the activity. A file edit ends the `execute` discount.
- **Reviews.** An applied review counts as new advice and votes.

## State

The adapter keeps its state in the main loop as `loop.auto`. Classic Auto writes its decision and state together before dispatch. The effort-first policy reserves a version with the previous state. A reservation contains no proposed vote, route, or pin. A failed reservation cannot authorize the selected request or consume the queued command. At dispatch, Router starts the decision write against the reserved version.

If the reservation fails or Router detects a new hold, it can use a permitted native request on a different model. If both requests name the same physical model or the native model is held, Router refuses the step. A lost reply write cannot overwrite newer state or repeat a command that Router already sent.

| Field | Content |
| --- | --- |
| `state.demand`, `state.demandCause` | The voted demand and what set it |
| `state.routedDemand`, `state.routeCause` | The demand that the current route was accepted for, and the cause of its last move |
| `state.turn`, `state.votes`, `state.holdUntilTurn` | The vote clock and the escalation hold |
| `state.escalatedSignature`, `state.escalatedIndex` | The last failure that escalated. One occurrence escalates once |
| `state.headroom` | An escalation that still looks for a stronger route |
| `incumbent`, `incumbentId` | The current route and its physical model ID |
| `incumbentOrigin` | `external-fallback` after Claude Code's fallback |
| `activity`, `advice`, `boundedExecute` | The capability column, the last advice and the `execute` discount |
| `demandResult` | The last demand result, which later steps reuse |
| `mode`, `catalog`, `changeCause` | Fingerprints that show a mode or catalog change |
| `savedPin`, `fallback` | What to restore after a one-turn pin |
| `version`, `generation` | The schema version and the history that the state belongs to |

A move compares voted demand with `routedDemand`, the last demand that the route accepted. A blocked move can change voted demand but leaves `routedDemand` unchanged. The move stays pending.

Normally, `same-route` accepts the new demand without a switch. In effort-first Auto, a temporary effort hold can block a qualified upgrade. If the selected pair falls short, the higher demand stays pending. The next turn must still pass the upgrade tests.

| Event | Effect |
| --- | --- |
| First decision of a history | Demand starts at `baselineTier`. Routed demand starts at the current route's capability, or at the baseline if it is unrated |
| Compaction, rewind or `/clear` | The state starts over, except the list of models that holds took away. A compaction or rewind keeps a running pin's saved route |
| Engine change or `/router off` | The state is dropped. The cache observations stay |
| Claude Code's fallback | Only a reply that identifies the responding model can replace the current route. An unanswered request does not replace it, even after a history reset |
| Hot reload | Compatible state survives. A change of `autoPolicy` resets demand and votes. Physical observations stay. Startup does not run again. |

The catalog fingerprint covers `models`, `policy`, `cache`, `activityRouting`, `autoTuning` and the allowed aliases. A hold, cache warmth and a response's dated model ID do not count as a catalog change.

## Auto rows

A `start`, `review` or `observed` decision row of an `auto` turn carries `auto`, except on an explicit effort override and a classifier outage. It holds the demand, the target and the move (see [Shadow rows](#shadow-rows) for those names), then what says why routes were not taken:

| Field | Meaning |
| --- | --- |
| `tiers` | The classifier's probability for `micro`, `low`, `medium` and `high`, in that order. Left out when the row asked the classifier nothing |
| `routes` | Counts of the profile's routes: rated, unrated and excluded by a hard constraint. An excluded route also counts as rated or unrated |
| `incumbentCap` | The capability of the current route, if rated |
| `blocked` | Up to three excluded routes that meet the requirement, cheapest first, with reasons. A route that cannot take its effort (`effort-unsupported`) is not listed, whatever else excluded it |
| `profile` | The provider name and a hash of the model aliases and IDs. It contains no path |

Rows written by an earlier version have none of these fields. `/router decisions` prints them except `profile`.

## Shadow rows

In `shadow` the table serves the turn. The hook also asks the engine for one proposal against the route that really runs. The proposal keeps its own demand state in `loop.shadow`. It keeps no route history.

A `start` or `review` decision row then carries `alt`. An `auto` row records `policy` for `effort-first`, `goal-first`, `session` and `episode`. Classic rows omit it. It carries the same first group in the field `auto`, plus `move`: `demand`, `reason`, `headroom`, `targetReason`, `requirement`, `outcome`, `route`, `capability`, `minUsd` and `maxUsd`. The next fields come from one `decideMove` call with the table's route as the current route. `serve` and `move` here exist only in shadow rows. `incumbentCap`, `blocked` and `profile` are also in [Auto rows](#auto-rows), and a shadow row's `blocked` lists routes excluded for their effort too:

| Field | Meaning |
| --- | --- |
| `serve` | The route that live `auto` would send, as `alias@effort` |
| `move` | The move reason, `pinned`, or `unavailable` |
| `incumbentCap` | The capability of the table's route, if rated |
| `blocked` | Up to three excluded routes that meet the requirement, cheapest first, with reasons |
| `profile` | The provider name and a hash of the model aliases and IDs. It contains no path |

`move` is `unavailable` on a keyword turn, and when the current route is unrated and no routed demand is known.

Read the rows with these limits:

- Each row starts from the table's route. It is one step, not a simulated `auto` session.
- A live session keeps the demand that it accepted at its last move. Shadow uses the current route's capability.
- Shadow sees no mode or catalog change, no re-entry after a fallback and no activity from earlier turns.

[Evaluation](evaluation.md#traces-and-replay) covers trace export and replay.

## Checks

```sh
node --test test/auto-engine.test.mjs test/hook-auto.test.mjs test/hook-shadow.test.mjs
```

The tests call no paid API and no classifier. They cover the vote rules, each constraint, each move case, pins, reloads and the shadow fields.
