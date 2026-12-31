# Routing

This page explains why a turn ran on a given model and effort. A **route** is a model plus an effort.

## How a turn gets its route

A classifier rates the prompt. Router turns the answer into one route, then applies its limits before the request leaves.

```mermaid
flowchart TD
  P["Prompt"] --> X{"Pin?"}
  X -->|"yes"| PT["The tier's own route<br/>classifier not asked"]
  X -->|"no"| C["Classifier rates<br/>tier, goal, phase"]
  C -->|"answer"| M["Default route for<br/>tier and activity"]
  C -->|"no answer"| K["Keep the<br/>running route"]
  M --> MO["Mode step:<br/>cost, balanced, quality"]
  MO --> G["Is a switch worth it?<br/>votes, cache cost,<br/>checkpoint"]
  G --> L["Limits: context,<br/>holds, history"]
  PT --> L
  K --> L
  L --> R["Request with<br/>model and effort"]
  classDef core fill:#ecfdf5,stroke:#059669,color:#064e3b
  classDef ext fill:#eef2ff,stroke:#6366f1,color:#1e1b4b
  classDef stay fill:#f1f5f9,stroke:#64748b,color:#0f172a
  class M,MO,G,L core
  class C ext
  class P,X,K,PT,R stay
```

The chart shows the `table` engine, the default. `shadow` sends the same route. `auto` replaces the cell and mode steps ([Engines](#engines)). A [prompt keyword](user-guide.md#move-one-turn-with-a-prompt-keyword) moves the tier that the classifier chose.

If no answer arrives, the running route stays until an outage hands the turn to your session model ([user guide](user-guide.md#when-the-classifier-gives-no-advice)).

## Tiers and activities

The **tier** says how hard the work is: `micro`, `low`, `medium` or `high`. Each tier has one **base route**.

The **goal** says what the task must deliver. Its name is the **activity**. The **phase** says what the current step does. The activity can give a tier a different route than its base route.

| Activity | The task produces |
| --- | --- |
| `code` | Changed code or config, with its tests |
| `debug` | A found cause: failing tests, stack traces, "why does X..." |
| `explore` | An answer: explain code, find where something happens, research |
| `plan` | A decision or plan: design, task breakdown, trade-offs |
| `review` | Findings about existing code: a PR, a diff, an audit |
| `ops` | Specified operations as the final deliverable |
| `docs` | Prose for people: README, docs, comments, commit messages |

The phases are `produce`, `reason`, `verify`, `execute`, `report` and `uncertain`.

- A goal or phase applies only at 60% probability or more (`policy.activityMass`). Below that, a new task uses the base route.
- A verify or execute phase at that bar uses the `ops` cell, even when the goal is `code`. The router uses the lower of the two probabilities.
- A mixed step, such as "run the tests and fix them", is not verify-only. It keeps its goal.
- For goal `ops`, a `reason` phase uses the same-tier `debug` cell. A `produce` phase uses `code`. A `report` or unclear phase gives no `ops` discount.
- Ollama gives no phase, so it never reaches the `ops` cell.
- The goal is kept in memory for the session as untrusted classifier context. A new task replaces it. A compaction, a history rewind or the end of the session clears it. No goal text is written to the records.

### Default routes

A `·` cell uses the base route. Bold cells are overrides.

| Activity | `micro` | `low` | `medium` | `high` |
| --- | --- | --- | --- | --- |
| Base route | Haiku · medium | Haiku · high | Opus · medium | Opus · high |
| `code`, `debug`, `plan`, `review` | · | **Sonnet · high** | · | · |
| `ops` | · | · | **Haiku · high** | · |
| `explore`, `docs` | · | · | · | · |

The matrix is the Anthropic profile. These are `DEFAULTS` in `lib/config.mjs`. Other providers have their own routes ([providers](providers.md#new-provider-modes)). To change a cell or turn activity routing off, see [Activity routing](configuration.md#activity-routing) and the [user guide](user-guide.md#edit-routes-and-policy).

The router compares routes, not labels. If a new activity resolves to the route already running, nothing changes.

## Modes

The default is `balanced`. In Auto, the mode changes [capability requirements and preferences](configuration.md#auto-presets). The rules and tables below describe **Table** and its diagnostic mode, **Shadow**.

| Mode | The route becomes |
| --- | --- |
| `cost` | The tier below, if that model is cheaper per turn: by its cache-read price, or by its input price when its cache is `disabled`. Else one effort level lower. `high` keeps its model and drops one effort level. Never below `low`. |
| `balanced` | The configured route, unchanged. |
| `quality` | One effort level higher on the same model. Else the route of the tier above. Never into [`max` that Router may not pick](#what-router-never-picks-by-itself). |

- `micro` turns keep their route in every mode. Only the classifier makes a turn `micro`.
- A `micro` answer counts as `low` when a prompt you typed, at the keyboard or through Remote Control, names a document (`.md`, `.markdown`, `.txt`, `.rst`, `.adoc`, `.org`) that the classifier did not read. It usually did not: only [`context.sendNamedFile`](configuration.md#send-a-named-file-to-the-classifier) lets it. Named code and configuration files do not count, and neither do subagent spawns. The decision record keeps the classifier's own answer.
- An effort moves only to a level the model lists in `models.<alias>.efforts`. A route with a `null` effort has no effort step.
- At `low`, `cost` uses the `low` base route without its activity override.
- Haiku 5.5 prefers `high` in `quality`. The one exception is medium `ops`, which can use `xhigh`. Explicit higher efforts stay.
- A mode change applies from the next turn. A running task still passes the checks in [Changes during a task](#changes-during-a-task).
- A pin runs the tier's configured route in every mode.

With `table` and `shadow`, a mode also changes how much evidence a switch needs. `cost` moves down sooner. `quality` moves up sooner and down later. [Policy and modes](configuration.md#policy-and-modes) lists the values.

The mode comes from the first of these that sets one: the session (`/router mode`), the [setup](configuration.md#setups) in use, a pane override, a project file, the profile, then `balanced`. [Project routing settings](configuration.md#project-routing-settings) has the file names. The band shows the mode as a chip.

### Every decision

The route each mode gives a session's first turn, for each classifier answer. The data is the router's real decision path. Here `ops` means an accepted bounded `execute` phase. The `uncertain` row is a fresh session on the `low` baseline.

`npm run docs:modes` generates the tables. `test/mode-matrix.test.mjs` fails when they are stale. The opt-in [consultant](architecture.md#consultant) changes how an eligible move is served, not the default route matrix.

<!-- mode-matrix:start -->
**Built-in routes**

| Classifier | Activities | cost | balanced | quality |
| --- | --- | --- | --- | --- |
| micro | code, debug, explore, plan, review, ops, docs, uncertain | Haiku · medium | Haiku · medium | Haiku · medium |
| low | code, debug, plan, review | Haiku · high | Sonnet · high | Sonnet · xhigh |
| low | explore, ops, docs, uncertain | Haiku · medium | Haiku · high | Haiku · high |
| medium | code, debug, plan, review | Sonnet · high | Opus · medium | Opus · high |
| medium | explore, docs, uncertain | Haiku · high | Opus · medium | Opus · high |
| medium | ops | Haiku · medium | Haiku · high | Haiku · xhigh |
| high | code, debug, explore, plan, review, ops, docs, uncertain | Opus · medium | Opus · high | Opus · xhigh |
| uncertain | code, debug, plan, review | Haiku · high | Sonnet · high | Sonnet · xhigh |
| uncertain | explore, ops, docs, uncertain | Haiku · medium | Haiku · high | Haiku · high |

<details>
<summary>`routes.high` = Opus · xhigh</summary>

| Classifier | Activities | cost | balanced | quality |
| --- | --- | --- | --- | --- |
| micro | code, debug, explore, plan, review, ops, docs, uncertain | Haiku · medium | Haiku · medium | Haiku · medium |
| low | code, debug, plan, review | Haiku · high | Sonnet · high | Sonnet · xhigh |
| low | explore, ops, docs, uncertain | Haiku · medium | Haiku · high | Haiku · high |
| medium | code, debug, plan, review | Sonnet · high | Opus · medium | Opus · high |
| medium | explore, docs, uncertain | Haiku · high | Opus · medium | Opus · high |
| medium | ops | Haiku · medium | Haiku · high | Haiku · xhigh |
| high | code, debug, explore, plan, review, ops, docs, uncertain | Opus · high | Opus · xhigh | Opus · xhigh |
| uncertain | code, debug, plan, review | Haiku · high | Sonnet · high | Sonnet · xhigh |
| uncertain | explore, ops, docs, uncertain | Haiku · medium | Haiku · high | Haiku · high |

</details>
<!-- mode-matrix:end -->

## What Router never picks by itself

- **Effort `max`** on Claude, GPT and other models. On Opus 5.6 and Sonnet 5.6 it costs about three times as much as `xhigh` and takes two to three times as long, for 2 to 3 benchmark index points. GLM, Kimi, DeepSeek and MiniMax models are exempt: they offer no `xhigh`, so their `max` is the ordinary level after `high`, in the built-in routes too. Router reads the family from the model `id`, not from the alias. A DeepSeek, z.ai, Kimi or MiniMax profile runs its strongest built-in routes at `max`. If you put another family's model into one of them, by replacing the `id` or by naming the model without an `effort`, it runs at the highest level below `max` that the model lists. A `max` you write yourself is kept; only `cost` mode lowers it one level, like any other `high` route.
- **Claude Fable**, in `auto` and `shadow`. `table` runs Fable only where a route or a `fallbacks` chain names it.

Your own choice still wins: a route you wrote that differs from the built-in one, a [`fallbacks`](configuration.md#accounts-and-fallback-chains) target, `morethink` or `/router effort up` from `xhigh`, and the route the session already runs. In `auto`, a written route lets Router use that model at that effort, and at no other effort that the rule covers. The [`quality` effort step](auto-engine.md#quality-at-the-top-of-the-scale) does not use this permission. If nothing else could run the turn, for example when Claude Code allows only Fable, Router does not apply the rule.

## Engines

Choose **Table** for fixed tier routes or **Auto** to let Router choose the model and effort. The choice applies to this project from the next turn. Use **Undo** to revert it.

| Choice | Command | What it does |
| --- | --- | --- |
| Table (default) | `/router engine table` | Uses the route for the tier and activity, adjusted by mode. |
| Auto | `/router engine auto` | Chooses from eligible models using capability, price and your mode. Starts light on easy work and tries effort changes before changing models. |

In Auto, start with **Balanced**. Cost limits the choice of Claude models. Quality favors stronger routes. Auto does not use the tier table or its mode patches. It reads `routes` and `activities` only to learn [which Fable and `max` pairs you chose](#what-router-never-picks-by-itself). A target is not a move: the running route still has protections against unnecessary switches. One hard answer must pass the cost of the switch on its own. Several in a row count together, so sustained hard work still reaches the stronger model in a long conversation. After a repeated error Auto looks for a stronger route. If there is none, it can try a route without a rating, but not one with a lower effort or a weaker model. If the current route is still eligible and no such alternative exists, Auto keeps it.

Only a command that ran and failed counts as an error here. A tool call that Claude Code refused, a hook that blocked it, or an edit of a file that was not read yet does not.

If you already used Auto in 1.43, see [upgrading](user-guide.md#upgrading-from-143). To diagnose a choice without serving Auto, run `/router engine shadow`. This keeps Table in charge and records proposals from classic Auto. It does not preview the new Auto selection. Start a fresh conversation for a complete [replay trace](evaluation.md#export-and-replay).

Tuning is in [Routing engine](configuration.md#routing-engine) and [Tune by symptom](configuration.md#tune-by-symptom). Internals are in [Auto engine](auto-engine.md). Capability declarations are inputs, not quality guarantees.

## Changes during a task

The classifier labels a turn from its prompt, and the work can change. A brief that reads as `ops` can turn into coding. The router checks the route again during the task. These rules apply to `table` and `shadow`. `auto` reassesses context, images, availability and the cash cap at each step instead.

```mermaid
flowchart LR
  A["Running route"] -->|"turn edits a file"| U["Up to the tier's<br/>code or docs route"]
  A -->|"same error twice,<br/>edit between"| E["Try a stronger tier;<br/>hold at the top tier"]
  A -->|"review every<br/>4 requests"| V["Classifier asks again"]
  V -->|"stronger"| U2["Up after votes<br/>and cache check"]
  V -->|"cheaper"| D["Down after dwell,<br/>checkpoint, payback"]
  classDef up fill:#fef3c7,stroke:#d97706,color:#451a03
  classDef down fill:#e0f2fe,stroke:#0284c7,color:#082f49
  class U,E,U2 up
  class D down
```

| Trigger | Move | Limit |
| --- | --- | --- |
| The turn's tool calls edit a file | Up to the tier's `code` route (`docs` for Markdown, text or `docs/` files), if stronger | Up only, with no classifier answer needed. A hold, an incompatible history, an unknown context or the cash cap stops it |
| The same tool error twice, with an edit between | Tries the first higher tier with a stronger route that can use this history | At the top tier, the decision log says `escalation-exhausted` instead of moving up. Both outcomes start a hold of `escalationHoldTurns` turns. The cash cap can stop a move up |
| A review: every `policy.reviewEveryRequests` requests (4) the classifier is asked again in the background | Up or down, at the first step after the answer arrives | A step never waits. `0` turns reviews off |
| A new prompt that continues the task | Decided like a review | A progress notification cannot justify a downgrade |
| The context outgrows the model's window | The nearest tier whose model fits | Applies only when a larger window is needed |
| An API failure that is the model's fault | A stand-in while the model is held out | [When a model fails](user-guide.md#when-a-model-fails) |

For a move up, a stronger tier takes two agreeing answers, or one answer for a clear two-tier jump. A stronger activity takes one answer that clears the cache check.

A move down on the same task needs all of these:

- **Dwell.** At least `policy.minDwellRequests` requests (8) since the last model change. In Auto, leaving a [full plan account](configuration.md#plan-accounts-near-their-limit), at 100% of a limit that does not refill, does not wait for it.
- **Checkpoint.** Fresh completion evidence after that change.
- **Support.** At least 90% probability for the cheaper tier or activity (`policy.downgradeMass`, 65% in `cost`).
- **Payback.** The cheaper route must repay its cache write. A costly write raises the support bar.

A cheaper tier lands where the whole answer points. If the classifier says `micro` 63% and `low` 30%, the turn moves to `low`, which has 93% support.

Auto makes one exception to the checkpoint and the payback, so that a session that only repeats a check, such as a review watcher, is not held for good. It applies when a prompt or a scheduled trigger starts a turn after the running route's cache expired, the cheaper route has the same capability, and the turn before left nothing open: no file change, agent or check without a passed check after it. Staying would write the context again too. A turn that a progress notification starts, such as a finished background command, still waits. Dwell and the support bar still apply. An automatic cache has no sure lifetime, so it never counts.

A checkpoint is one of these:

| Route's activity | Evidence |
| --- | --- |
| Any | A passed test runner, type checker or linter, alone or after `&&` |
| `ops` | The last command succeeded, with no edit or delegated agent since |
| `docs` | The last edit succeeded and touched only Markdown, text or `docs/` files, with no command beside it |
| `explore`, `plan`, `review` | The turn finished with no edit, run or delegation, and the last tool result was not an error |
| `code`, `debug` | Only a passed check counts |

A failed check blocks every shortcut. A check piped into another command, followed by `;` or `|| true`, or sent to the background does not count. Newer edits, shell writes or delegation cancel earlier success. If the transcript cannot be read, or a compaction or rewind invalidated the cursor, the move stays held.

A repeated failure that no higher tier can answer holds a `table` move down in the same way, on a new task too, until the dwell and a checkpoint. The failure stays unused, so a later activity can still escalate on it.

While a move waits, the band says why: `… cheaper after a check`, or `= fits` for an activity that stays. A move up shows as `↑ code`, a move down as `↓ ops`.

A pinned turn does not move. The next turn starts from the route the last turn ended on. These thresholds are not tuned on data.

The [consultant](architecture.md#when-router-asks) can replace a move to a stronger model with advice. It runs only at an eligible prompt or repeated-failure boundary, not on a background review.

## Compacting before a switch (shadow)

When Router moves the main conversation to another model, it works out whether compacting on the current model first would have been cheaper. It only records this: it never compacts, and no route changes because of it. The row of the switch in `/router decisions` shows the verdict, and `/router report` counts them beside the predicted and actual cache write of the switch.

Both sides are priced over `policy.downgradeHorizonTurns` requests. Switching with the full context writes what the new model does not already hold, then reads it. Compacting first pays one summary request on the current model (a cache read, or a write when its cache is cold) and its output, then writes and reads the smaller context. The summary (about 4,500 output tokens), the compacted size (about 37,000) and the added time (about 44 s median, 66 s p90) are medians over 305 compactions, kept in `lib/compact-shadow.mjs`.

It says "would compact" only when the context is at least 150,000 tokens, the switch is at the start of a turn, no check is failing repeatedly and the current model is not held, and the saving is at least a quarter of what the full switch costs. Otherwise it names the first condition that failed: `unpriced`, `small-context`, `mid-turn`, `failing` or `no-clear-saving`. Decisions and constraints that a summary loses are not priced.

A version that compacts would have to hold the switch until after `turn.complete`, because Claude Code refuses `$.session.compact` during a turn.

## Why these defaults

The numbers come from Anthropic's system cards and from a replay of one developer's sessions at list prices. They do not measure this router's answer quality or your bill.

| Row | Reason |
| --- | --- |
| Base route | The tier ladder. It runs for every cell without an override, and for every turn with activity routing `off` |
| `high`: Opus · high | In a small own test on 2026-12-28, Opus 5.6 passed 12 of 12 runs at `medium` ($0.31 a run) and at `high` ($0.35), and 11 of 12 at `xhigh` ($0.50). The test had four hard steps in one Go project with short prompts and no long sessions, so it cannot rank the efforts. It showed no gain for the higher price. `quality` still runs `xhigh` |
| `code`, `debug`, `plan`, `review` at `low`: Sonnet · high | Haiku trails most on code. Sonnet at `high` scores well above Haiku. Sonnet at `medium` does not |
| `ops` at `medium`: Haiku · high | Command runs last many requests, so Haiku repays its cache write. `ops` at `high` stays on Opus because Haiku is weaker on multi-step tool work |
| `explore`, `docs` | Moving them saved nothing in the replay. Haiku also trails on research |

Anthropic's results behind the rows, mostly at other efforts and in other harnesses:

- **Terminal-Bench 4.0:** Haiku 5.5 39.2%, Sonnet 5.5 70.6%, Opus 5.5 66.4%.
- **FrontierCode Main:** Sonnet at `high` about 49%, Haiku at `high` about 42%, Sonnet at `medium` about 37%, Opus at `medium` 54.6%.
- **Humanity's Last Exam with tools:** Haiku 50.1%, Opus at `medium` 63.0%.

Each model keeps its own cache. A model change writes the whole conversation into the new cache. At 350,000 tokens of context and list prices:

| Cost | Haiku 5.5 | Sonnet 5.6 | Opus 5.6 |
| --- | --- | --- | --- |
| Write the context once (one-hour cache) | $0.35 | $1.40 | $2.80 |
| One request on a warm cache, 3,000 output tokens | about $0.03 | about $0.07 | about $0.13 |

- Opus to Haiku repays in about 4 requests, Sonnet to Haiku in about 9. Command runs lasted 6 to 11 requests at the median, so the `ops` move repays. Question runs lasted 1 to 3, so moving `explore` does not.
- Opus to Sonnet repays in about 22 requests. That is why `medium` and `high` work stays on Opus.
- Haiku costs five times its list rates above 100,000 tokens (`models.haiku.longContext`). The table includes this.
- Opus 5.6, Sonnet 5.6 and Haiku 5.5 keep one cache across efforts. The five default routes use three caches.

The router does this sum for every move with the prices in `router.json`. All dollar figures are list-price estimates. They are not your bill and not measured savings.

## Known limits

- **Quality evidence is limited.** The [Go ledger experiments](reports/routing-benchmark.md) compare results for one project. They do not isolate the effect of routing. [Evaluation](evaluation.md) lists what is measured.
- **The replay is small.** It covers 10 days of one developer's main conversation, 11 sessions with router markers. The default matrix came out between 2% below and 1% above what ran. A few percent is one or two cache writes. The replay keeps each request's output, so it cannot show that a weaker model needs more requests. Its tools show `code`, `ops`, `docs` and reads, not `debug`, `plan` or `review`.
- **Labels can be wrong.** The goal and phase come from the prompt. The tools correct a turn only upward. The Classifier tab's **Label fits tools** bar checks your own turns against the tools they used. It shows compatibility, not accuracy.
- **On Opus, Sonnet, Haiku and Fable 5.x, effort changes only on a request that carries your input.** Claude Code states effort per message on these models, unless `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS` is set. A new effort reaches the API only on such a request: the turn's first one, and the one that delivers a prompt you queued while the turn ran. From Claude Code 2.1.348 (Router keeps the old behavior on older builds), a tool-result step keeps the effort of the last of these requests: on Claude Code 2.1.348 a step asked for `high` and `low` was sent. So the router picks the effort at the start of the turn and keeps it for the turn's tool steps, until a queued prompt of yours arrives. A task notification or another session's message does not count. In the pane's Auto and other effort-first policies, a held tool step does not use up a drop in effort that it cannot send. The usual move checks still apply. The band, the decision record, the savings and the dwell name the effort that was sent. A model change inside the turn still applies, and it runs at that effort. In the pane's Auto and other effort-first policies, a switch to Fable that needs a different effort must wait for a new turn. Opus 4.8, Kimi and GLM, and any model with the experimental betas off, take the new effort on every step. A replay of an older trace shows the effort the old router asked for. The request parameters in the transcript show what ran.
- **A cache hit after an effort change is likely, not guaranteed.** Claude Code's prompt-caching docs say an effort change keeps the cache on the 5.5 models. In 104 changes from 30 days of transcripts, 102 requests still read the cache. This is a transcript count, not a controlled test.
- **Thresholds are untuned.** Votes, dwell, support bars and mode patches are starting values.
- **A mode that goes against the notes.** `cost` at `medium` for `ops` runs Haiku · medium, although Haiku trails on shell work (Artificial Analysis v5.0.1 Terminal-Bench 4.0: Haiku 5.5 at medium 15.2%, Sonnet 5.5 29.8%). Repeated tool errors still escalate it.

## Sources

- Claude Haiku 5.5 system card: Table 8.1.A; FrontierCode Main by effort (Figure 8.3.A); Terminal-Bench 4.0 (section 8.4); Humanity's Last Exam with tools by effort (Figure 8.8.1.A); OSWorld 2.1 (Figure 8.9.3.B).
- Claude Sonnet 5.5 system card: Table 8.1.A; FrontierCode by effort (Figure 8.4.A); CursorBench 4.0 by effort (Figure 8.8.A).
- Claude Opus 5.5 system card: Table 8.1.A; FrontierCode (section 8.4); CursorBench 4.0 (section 8.8).
- Anthropic prompting guides for Haiku 5.5 and Sonnet 5.5: effort starting points, and the Haiku `xhigh` risk in multi-turn chat.
- Artificial Analysis v5.0.1 Terminal-Bench 4.0 results.
- List prices: [`lib/prices.mjs`](../lib/prices.mjs). Defaults: `DEFAULTS` in [`lib/config.mjs`](../lib/config.mjs).
