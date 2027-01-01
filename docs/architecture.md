# Architecture

This page is for contributors. It covers the event flow, the modules, the state, the failure rules and the Claude Code facts behind them.

Router is a Claude Code Mod. At each main conversation step it can change two fields of the request: `model` and `effort`. Claude Code builds and sends the request, runs the tools and keeps the cost ledger.

```mermaid
flowchart LR
  DEV["Developer"] <-->|"prompts,<br/>/router, pane"| CC["Claude Code"]
  CC <-->|"events and<br/>$ calls"| MOD["Router Mod"]
  CC <-->|"model request,<br/>response"| API["Model provider<br/>(remote)"]
  MOD <-->|"bounded text,<br/>advice"| CLS["Classifier<br/>(remote or Ollama)"]
  MOD -->|"reads"| FILES["Profile and<br/>project files"]
  MOD <-->|"counts, holds,<br/>preferences"| STORE["$.store"]
  classDef core fill:#ecfdf5,stroke:#059669,color:#064e3b
  classDef ext fill:#eef2ff,stroke:#6366f1,color:#1e1b4b
  classDef store fill:#fff7ed,stroke:#ea580c,color:#431407
  class MOD core
  class API,CLS ext
  class FILES,STORE store
```

What crosses each boundary:

- **Claude Code and Router.** Events go in. A changed `model` and `effort`, or an unchanged request, comes out. Router does not use Claude's credentials.
- **Router and the classifier.** Clipped prompt and dialogue text goes out, with the classifier's own key, and with `context.sendNamedFile` on, the start and a digest of a named file. Tier, activity, phase and continuation come back, and with a file excerpt, whether the context was enough. [Text sent to a classifier](#text-sent-to-a-classifier) has the limits.
- **Router and the model provider.** A [keep-warm ping](configuration.md#keeping-the-cache-warm) while a long tool of the main conversation runs: `$.model.fork` sends the conversation again, as the last request sent it and without its reply, plus one line that asks for a one-word reply, to the model that answered. `"keepWarm": "off"` stops it. Besides that, nothing when the [consultant](#consultant) is off. There is no gateway, port or helper process. With the consultant on, Router asks Claude Code for one tool-less completion per consultation: the masked packet goes out, the advice comes back.
- **Router and files.** Router reads the profile, project settings, agent definitions and the optional evidence overlay. With [`context.sendNamedFile`](configuration.md#send-a-named-file-to-the-classifier) on, it also reads a file that a typed prompt or a `classify` subagent's task names. With the consultant on, it also reads project files the session read or changed, for the packet. The only file it writes is a trace export.
- **Router and `$.store`.** Counts, labels, routes, holds and preferences. The exception to "no text" is the first 300 characters of an API error message in a `failure` row.

## Request flow

```mermaid
sequenceDiagram
  autonumber
  actor Dev as Developer
  participant CC as Claude Code
  participant Mod as Router
  participant Cls as Classifier
  participant API as Provider
  Dev->>CC: Prompt
  CC->>Mod: prompt.submit, turn.start
  Note over Mod: Keep the origin<br/>Fix the config
  CC->>Mod: turn.step 0
  Mod->>Cls: Bounded text and questions
  Cls-->>Mod: Structured advice
  Note over Mod: Decide<br/>Write the loop
  Mod-->>CC: next(e) with model and effort
  CC->>API: Request
  API-->>CC: Response and usage
  CC-->>Mod: Step result
  Note over Mod: Record cache<br/>and usage
  loop Each tool continuation
    CC->>Mod: turn.step n
    Note over Mod: Review, observed<br/>work, context fit
    Mod-->>CC: next(e), same or new route
  end
  CC->>Mod: turn.complete
  Note over Mod: Write counts<br/>and rows
```

| Event | What the hook does |
| --- | --- |
| `session.start` | Loads the settings, then reads `$.store` records from a timer so the start does not wait |
| `prompt.submit` | Remembers the prompt's origin and can attach [consultant advice](#consultant) before the first step |
| `session.append` | Notes a person's queued prompt entering a running turn: that step can take a new effort |
| `turn.start` | Fixes the turn's config and routing mode, and drops the cached account holds |
| `turn.step` | Routes a main step. A subagent step passes unchanged |
| `agent.spawn` | Chooses one model for a [subagent](#subagents) |
| `tool.run` | While a long main-thread tool runs, times a [keep-warm ping](configuration.md#keeping-the-cache-warm) (`$.model.fork`). The ping raises no `turn.step` |
| `classic.PermissionRequest` | Stops that ping: a dialog may be waiting for the person |
| `turn.complete` | Ends reviews, places the route line, writes the records, and can run a failed turn again |
| `classic.PostToolBatch` | Can attach consultant advice after a [repeated command failure](#when-router-asks) |
| `classic.StopFailure` | Classifies an API error and holds a model or an account |
| `session.compact` | Resets the history evidence after a committed main compaction |
| `session.end` | Flushes counts and traces |
| `/model`, `config.set`, `classic.PostModelSwitch` | Turns routing off after a person selects a model. `/model` alone does so only when it names the running model, as that raises no switch |
| `ui.render` | Draws the band, pane, route line, footer label and spinner text |

Initial classification normally runs at the first step. [Consultant](#when-router-asks) can run it at prompt submission instead. Every `reviewEveryRequests` requests, a background review asks again, and no step waits for it.

### Text sent to a classifier

Only the active classifier receives text. The hook reads the transcript, and `stateOf` in `lib/classifier-apis.mjs` builds these fields:

| Field | Content | Sent when |
| --- | --- | --- |
| `currentRequest` | The turn's prompt | Always |
| `recentDialogue` | The newest user and assistant text before it, with roles | Main turns and reviews |
| `activeGoal` | The last prompt that set a goal in this session | Activity routing is on, and a goal exists |
| `currentStep` | The prompt. On a progress turn, the report. In a review, the newest assistant text of the turn | Activity routing is on |
| `namedFileContent` | Up to 4,000 characters of a file the typed prompt or a subagent's task names | [`context.sendNamedFile`](configuration.md#send-a-named-file-to-the-classifier) is on and the file passes its checks |
| `namedFileDigest` | Line, character and checkbox counts of the whole file, and a Markdown file's first headings. Under 2,000 characters | The same, and the file is longer than the excerpt |

- `context.recentTurns` limits the dialogue (default 6 entries). `context.maxTextChars` limits each text (default 1,200 characters). A longer text keeps its head and its tail. Two are exceptions: `namedFileContent`, the first 4,000 characters of the file, and `namedFileDigest`, under 2,000 characters.
- System messages, system reminders, tool inputs, tool results and images are never sent.
- What Claude Code writes into your messages around a local command or a `!` command is never sent: the caveat, the output, the `!` input, and a local command typed without arguments. Arguments you typed to a command stay, and so does a tag you only name in your text. Router drops whole tagged blocks at the start of a message's text, so a block you paste there goes too. When nothing else is left, as in Claude's answer to a `!` command, Router does not ask the classifier and keeps the current route.
- Text that matches the [secret patterns](configuration.md#classifier-secret-redaction) becomes `[redacted]` before Router clips it. The patterns can still miss a secret.
- A text longer than twice `maxTextChars` plus 131,072 characters is masked at its two ends only, each about `maxTextChars` plus 65,536 characters, cut at a line break. If the start has no line break far enough in, Router cuts inside the line and keeps only its first characters. A JSON secret or an element such as `<token>` that is still open at that cut is masked up to it, even when a prompt only names `<token>`; the text before it is kept. An end that has no line break there is left out.
- A progress turn (`task-notification`, `observer`, `observer-activity`, `auto-continuation`) sends the active goal as `currentRequest` and the report as the newest dialogue entry. This also applies with activity routing off.
- A subagent spawn sends its description and prompt as one clipped text, with no dialogue. With `context.sendNamedFile` on, `namedFileContent` and `namedFileDigest` of a file the task names go beside it.
- `system-one` requests also carry the model alias and effort of each tier's base route.

[Classifiers](configuration.md#classifiers) lists the destinations and keys.

### Classifier protocols

Each classifier names its wire protocol in `api`. One adapter per protocol returns the same advice shape.

| `api` | Request | Tier | Continuation | Activity and phase |
| --- | --- | --- | --- | --- |
| `system-one` | Typed `state` and `questions` | Choice | Yes | Same request |
| `openai-decisions` | State as JSON text in `input` | Choice | Yes, as a predicate | Same request |
| `ollama` | Chat, one-letter answer, thinking off | Share of letter probabilities | No | Second request, activity only |

With a file excerpt, `system-one` and `openai-decisions` also ask whether the context is enough. `ollama` does not. The answer moves no route.

A bad tier answer fails the request. A bad activity or phase answer becomes `null`, and the tier answer stands. With `activityRouting: off`, no adapter asks for activity or phase.

### Prompt origin

Only `prompt.submit` carries the origin. An idle prompt starts its turn inside `next(e)`, so that turn takes the origin. A queued prompt waits for a later turn with the same text. The queue holds 16 prompts for 10 minutes. An unmatched turn has origin `unknown`.

A progress origin marks the turn as the same task. A goal origin, such as `composer` or `peer`, can replace the goal. The goal lives in memory only, so a resume or reload loses it.

### Plan usage from a local proxy

One request leaves Router besides the classifier's: `GET <ANTHROPIC_BASE_URL>/_proxy/quota`, for [claude-proxy's plan usage](providers.md#plan-usage-from-claude-proxy). It goes only to plain `http` on `localhost`, `127.0.0.0/8` or `::1`. Its one header is the `X-Claude-Proxy-Key` line of `ANTHROPIC_CUSTOM_HEADERS`. No other header, no body and no session text is sent, the token is not logged or stored, and a redirect is not followed. Claude Code older than 2.1.333 cannot refuse a redirect, so Router reads nothing there.

It runs from a timer, off the turn path, with a 5 second timeout and at most once a minute. Any status but 200, an unknown `version` or another shape adds no data: the last reading counts until it expires. `lib/quota.mjs` parses the reply and names the accounts near their limit; the replay trace records those names.

## Responsibilities

```mermaid
flowchart TD
  HOOK["hooks/native-router.mjs<br/>every $ call"]
  HOOK --> UI["UI<br/>panel, band, lib/ui"]
  HOOK --> AUTO["Auto engine<br/>auto-route, auto-engine"]
  HOOK --> CLS["Classifier<br/>client, apis, contract"]
  HOOK --> REC["Records<br/>ledgers, usage, decisions"]
  UI --> REC
  AUTO --> TURN["Turn decision<br/>route, policy, activity, cost"]
  REC --> TURN
  TURN --> CFG["Config<br/>config, providers, prices"]
  CLS --> CFG
  OFF["Offline scripts<br/>replay, evidence"] --> AUTO
  classDef core fill:#ecfdf5,stroke:#059669,color:#064e3b
  classDef store fill:#fff7ed,stroke:#ea580c,color:#431407
  classDef stay fill:#f1f5f9,stroke:#64748b,color:#0f172a
  class HOOK,AUTO,TURN,CLS core
  class REC store
  class OFF,CFG,UI stay
```

The arrows show the main imports. Every function that takes `$` stays in the hook file. `lib/` is pure and keeps no module state. [CONTRIBUTING.md](../CONTRIBUTING.md#architecture) has the layering rules.

| Module in `lib/` | Responsibility |
| --- | --- |
| **Turn decision** | |
| `route.mjs` | The main-loop state, the table decision, context fit, stand-ins and cache observations |
| `policy.mjs` | Tier votes, escalation, cash gate and the outage count |
| `activity.mjs` | The activity that applies, route order and moves inside a tier |
| `modes.mjs` | The one-step route change of `cost` and `quality` |
| `keywords.mjs` | Prompt keywords and the moves that they make |
| `effort-override.mjs`, `effort-route.mjs` | `/router effort` for one turn |
| `facts.mjs` | Dialogue, repeated failures, checkpoints and observed work from the transcript |
| `cost.mjs` | Rates, cache keys, cost bounds and switch costs |
| **Auto engine** | |
| `auto-engine.mjs`, `auto-route.mjs` | The [auto engine](auto-engine.md) and its adapter |
| `route-evidence.mjs`, `capability-gaps.mjs` | The candidate list, and the unrated routes that the pane names |
| **Classifier** | |
| `classifier-contract.mjs` | Questions, criteria, credentials and retry limits |
| `handoff.mjs` | Which files a prompt names, and the `micro` answer for an unread document |
| `classifier-apis.mjs` | One adapter per wire protocol |
| `classifier-client.mjs` | Deadline, in-flight slot and pause |
| `redact.mjs` | Secret patterns |
| **Failover and subagents** | |
| `failover.mjs` | What an API error holds, for how long, and when to probe |
| `holds.mjs` | Holds as the pane, band and commands name them |
| `subagents.mjs` | The spawn decision and its counts |
| `consultant.mjs` | [Consultant](#consultant) eligibility, cost estimates, context packet and ledger |
| **Config** | |
| `config.mjs` | Defaults, validation and `MIN_CLAUDE_CODE` |
| `project-routing.mjs` | Project files and pane overrides on top of the profile |
| `setups.mjs` | Named routing patches on top of those layers |
| `providers.mjs`, `prices.mjs` | Provider presets and list prices |
| `evidence.mjs`, `evidence-apply.mjs` | Bundled capability data and the private overlay |
| **Records** | |
| `decisions.mjs` | Decision rows and prompt origins |
| `usage.mjs`, `savings.mjs`, `costs.mjs` | Priced replies by day, the no-routing comparison, and one cost for every readout |
| `activity-stats.mjs` | Activity, latency and cheaper-move counts |
| `ledgers.mjs`, `ledger-fold.mjs`, `records.mjs` | Record kinds, reset rules and archives |
| `replay-trace.mjs`, `trace-codec.mjs` | Shadow traces and their stored form |
| **UI** | |
| `view.mjs` | The view state that the band and pane draw |
| `panel.mjs`, `band.mjs`, `route-line.mjs` | Entry points for the pane, band and route line |
| `display.mjs` | Words for reasons, errors and models |
| `plugin-version.mjs` | Whether a newer installed version waits for a reload |
| `subcommands.mjs` | The one table of `/router` words |
| `probe-results.mjs` | Classifier probe figures, generated |
| **Offline** | |
| `replay.mjs` | Trace replay |
| `evidence-aa.mjs`, `evidence-probe.mjs`, `evidence-report.mjs`, `codex-evidence.mjs` | Evidence import, probe and coverage |

## UI layout

The router state becomes a model, a renderer turns the model into elements, and Claude Code draws them.

```mermaid
flowchart LR
  V["View, config,<br/>usage"] --> M["lib/ui/model/<br/>plain data"]
  M --> S{"e.surface"}
  S -->|"terminal or none"| T["lib/ui/terminal/"]
  S -->|"desktop, vscode,<br/>mobile"| G["lib/ui/graphical/"]
  G -->|"throws"| T
  classDef core fill:#ecfdf5,stroke:#059669,color:#064e3b
  class M,T,G core
```

- **Model.** It decides every condition, word and number. If the words differ by surface, it holds a `{ terminal, graphical }` pair. A tab renderer reads only its model.
- **Band.** `model/band.mjs` returns segments with a priority, and `fitSegments` drops the lowest when the row is narrow. The terminal band also reads the config and view for its hover controls.
- **Fallback.** If a graphical renderer throws, `orTerminal` logs the error and draws the terminal tree. Without an `onFallback` callback the error passes through, so a test fails.
- **Color.** `lib/ui/tokens.mjs` is the only file with colors. A model names a tone. Theme tones use Claude Code theme keys. Tiers, model families and activities use hex values.
- **Width.** From 72 columns (`PANEL_COLUMNS`) the terminal pane draws its sections in boxes. A row wider than a narrow pane moves whole parts to the next line; a table that would lose its columns that way has a narrow layout of its own.
- **State.** `ui.render` writes nothing. The hook owns the view and binds the actions.

The [user guide](user-guide.md#open-the-router-pane) explains what each screen shows.

## Decision and context

[Routing](routing.md) owns the rules that users see. This section maps them to code. It describes the `table` engine. `shadow` sends the same route and adds a proposal. [Auto engine](auto-engine.md) covers `auto`.

```mermaid
flowchart TD
  P{{"Tier pin?"}} -->|"no"| E{{"New repeated<br/>failure?"}}
  E -->|"no, or no stronger route<br/>below the top tier"| V{{"Votes and<br/>support bar"}}
  P -->|"yes"| PIN["The tier's<br/>configured route"]
  E -->|"yes, stronger tier"| UP["Stronger tier"]
  E -->|"yes, at the top tier:<br/>start hold"| L
  V -->|"up"| UP
  V -->|"down"| DOWN["Cheaper tier"]
  V -->|"same, pending,<br/>hold, no answer"| L["Same tier:<br/>activity route"]
  PIN --> F{{"Fit checks"}}
  UP --> F
  DOWN --> F
  L --> F
  F -->|"pass"| R["Send the route"]
  F -->|"fail"| ALT["Stand-in or<br/>session model"]
  classDef core fill:#ecfdf5,stroke:#059669,color:#064e3b
  classDef stay fill:#f1f5f9,stroke:#64748b,color:#0f172a
  classDef up fill:#fef3c7,stroke:#d97706,color:#451a03
  classDef down fill:#e0f2fe,stroke:#0284c7,color:#082f49
  class PIN,L,R core
  class ALT stay
  class UP up
  class DOWN down
```

| Stage | Function | Reasons |
| --- | --- | --- |
| Pin, keyword | `chooseCell` in `route.mjs` | `pinned`, the keyword |
| Tier | `decide` in `policy.mjs` | `escalation`, `escalation-exhausted`, `hold`, `hold-exhausted`, `no-advice`, `uncertain`, `same-tier`, `jump`, `upgrade`, `upgrade-pending`, `downgrade`, `downgrade-pending`, `downgrade-held`, `cash-gate` |
| Activity route | `lateralMove` in `activity.mjs` | `activity-up`, `activity-down`, `activity-pending`, `downgrade-held`, `cash-gate`, `hold` |
| Fit | `routeTurn` in `route.mjs` | `context-fit`, `context-unknown`, `context-full`, `model-held`, `model-unavailable`, `history-incompatible` |
| Outage | `onOwnModel` in `route.mjs` | `classifier-unavailable` |

Rules that the chart does not show:

- **Cell and route.** A cell is a tier and an activity. The route is the tier's base route with the activity's override on top. Two cells with the same model and effort never switch.
- **Route in use.** The loop keeps the route that the last decision ran (`loop.route`). A mode change or a route edit reaches the request only through a gate.
- **Route order.** `compareRoutes` orders by declared `strength`, then by effort. A pair that it cannot order counts as a move up, so it needs evidence.
- **Escalation** tries the first higher tier with a history-compatible route that is stronger than the running one or is a different request that cannot be ordered against it. It consumes the failure, clears votes and starts the hold on an escalation or at the top tier, where no higher tier exists (`escalation-exhausted`). Later stays in that hold use `hold-exhausted`. Below the top tier, a failure without a target stays unused so a later activity or compatible history can still escalate. While it is unused, a cheaper tier or route waits for `facts.downAllowed`, on a new goal too (`downgrade-held`).
- **Cash gate.** It blocks a cold write above `cashCapUsd` to a `credits` model. A blocked upgrade or escalation goes to the strongest plan tier, if that tier is above the current one.
- **First reply.** Before the history has a measured reply, there is no cache to protect. One vote is enough.
- **Keyword.** The classifier still answers. The keyword then moves the tier or effort past the switching gates, but not past the fit checks. It serves one turn.
- **Session model without a tier.** The loop starts at `baselineTier`, but records the model itself as the route in use.

### Support bar

A switch needs more support when it costs more. The bar is:

```text
bar = base + slope * tax / (tax + pivot)
```

The tax is the estimated extra cost of the switch, never below zero. Upgrades use `upgradeBase`, `upgradeSlope` and `upgradePivotUsd`. Downgrades use `downgradeMass`, `downgradeSlope` and `downgradePivotUsd`. For a downgrade, the tax is net of the savings over `downgradeHorizonTurns` turns. A `jump` skips this bar and the votes. It needs an answer two or more tiers up, with `jumpConfidence`.

With `policy.returnRule: apply`, the tax also counts the way back (`returnAdjustmentUsd` in `lib/cost.mjs`). Leaving a warm Claude model adds `RETURN_CHANCE * LATE_RETURN_SHARE` of the rewrite that a return after the lookback would pay (0.4 of switches come back, 0.45 of those late: defaults from one developer's sessions, not learned). A move back to a model on its last two warm requests subtracts the same amount. Only explicit caches with a lookback limit count. In `shadow`, `decide`, `decideMove` and `lateralMove` run both ways, keep the move without the rule and put the other one in the estimate as `returnRule`.

### Context fit

| Fact | Rule |
| --- | --- |
| Context size | The larger of the last usage and Claude Code's own estimate. There is no character-to-token fallback |
| Room | A request may fill 80% of a window (`CONTEXT_FILL`) |
| Unmeasured context | No move to a smaller window |
| Model history | A model with `requiresOwnHistory` never shares a conversation with another model |
| Images | A model with `imageInput: false` is skipped when the transcript has images |
| Window exceeded | The model is ineligible until the next history reset |

### Transcript evidence

`facts.mjs` reads tool calls and results. It sends none of them to the classifier.

| Evidence | Rule | Used for |
| --- | --- | --- |
| Repeated failure | The same normalized error twice in the last 40 messages, with an edit attempt between | Escalation |
| Checkpoint | A fresh success after the last route change, by activity | A cheaper move on the same task |
| Observed work | Files edited or commands run in this turn, after the last applied review | A stronger route in the same turn |

An error is a tool result that starts with `Exit code `: Claude Code starts the result of a command that ran and failed this way. Refused calls, hook errors and failed edits have no exit code and do not count.

Error text is compared by a hash. Colors, line numbers in stack frames and some timings are normalized first. Unknown noise stays, so a changed message counts as a new error.

The checkpoint cursor is an index into the normalized API messages, taken when the route changed. Claude Code's message count cannot locate it. A compaction, rewind or unreadable transcript invalidates the cursor, and then the cheaper move waits, except on an [expired cache](routing.md#changes-during-a-task). [Changes during a task](routing.md#changes-during-a-task) lists what counts as a checkpoint.

### Later steps

Each later step of a turn runs these in order:

1. **Review answer.** If a background review answered, `chooseRoute` runs on it as same-task advice. An answer about a replaced history is dropped.
2. **Observed move.** `observedMove` can take a stronger route for the observed work. Only the cash gate and the fit checks can stop it.
3. **Fit.** `continueRoute` keeps the route unless the context, images, model list or a hold rules it out.

When a tool returns an image, a running model that cannot read it moves to the strongest tier that can. A held model takes its stand-in instead, so its `fallbacks` chain and `cashCapUsd` still apply. Where the turn would go to the session's model and that model cannot read the images, a tier that can takes the turn.

Pinned and keyword turns skip steps 1 and 2. An outage turn skips all three. With `auto`, `continueProposal` replaces steps 2 and 3.

### Decision record

Each routed turn collects rows: `start`, `review`, `observed`, `failure` and `end`. A turn keeps at most 10, and equal reviews merge into one row. `turn.complete` writes them to `$.store`. A row names the route that Router chose. It does not prove what the provider served. The [user guide](user-guide.md#routing-decisions) explains the printed form.

## State and controls

```mermaid
stateDiagram-v2
  state "Start rule" as Rule
  state "Routing on" as On
  state "One-turn pin" as Pin
  state "Routing off" as Off
  state "Unavailable" as Un
  [*] --> Rule
  Rule --> On: saved on, or catalog route
  Rule --> Off: saved off, other model or selfRouted
  Rule --> Un: start check fails
  On --> Pin: pin or effort
  Pin --> On: turn ends
  On --> Off: /router off or person selects a model
  Off --> On: /router on or /clear
  Un --> Rule: fixed, then a new start or reload
```

- **Start rule.** A saved mode wins. Otherwise routing starts on if a tier route runs the session model. An activity override also counts when activity routing is on. With `auto`, any model in the catalog counts.
- **Self-routed model.** While the session runs a `selfRouted` name, routing is off over a saved mode, `/router on` and `/clear`. This Off is never saved. When the model is left without a person's choice, the saved mode or the start rule applies again.
- **`/clear`** starts a new session ID with routing on. No `session.start` fires, so the start rule does not run.
- **Unavailable** means an old Claude Code version, v0.8 gateway settings or a router file that does not load. Every request passes unchanged.
- **Model switch by Claude Code.** A `PostModelSwitch` with source `auto` or `resume`, and a `/model` run by a plugin, leave routing on. So does a `/model` the person cancels, which raises no `PostModelSwitch`.

[Change routing](user-guide.md#change-routing) covers the controls.

### `$.state` keys

`$.state` belongs to the session. It survives a hot reload and has no delete.

| Key | Owner | Content |
| --- | --- | --- |
| `view` | `updateView` | What the band and pane draw, with the last plan usage read in `quota`. `router.view` is its write-through cache |
| `loops`, id `main` | The main step | Route in use, votes, cache observations, model holds, and `auto` and `shadow` state |
| `loops`, id `first` | Auto dispatch | First request and attempt ID for per-message effort, fallback suspension, and whether effort-first already used startup |
| `loops`, id `intent` | Command handling | The pending pin or effort change, or `false` after retirement. The record version identifies the command. |
| `lines`, id `rl-<turn>` | `placeRouteLine` | What one route line shows |

The command record owns the pending choice. Router acknowledges a pin or effort change only after the command write succeeds. A view update cannot queue a command. Dispatch retires only the matching version. On reload, Router checks the command record against the last attempted command. A transient read failure is not evidence of cancellation.

The effort-first policy starts the view update with dispatch. A slow display write does not delay the request. The selected route is not proof that the provider used that model or effort.

On hosts with per-message effort, Auto records the first model and effort at dispatch. A failed or substituted reply can suspend routing for the turn even if the main loop write fails. Suspension applies to retries of the same turn, even at index zero. A continuation needs the first effort from the same attempt, not just the same turn. If Auto cannot establish a required effort, it uses the native fallback rules.

An effort-first dispatch also records that startup is spent. This fact survives a failed main-loop write. A reservation alone does not spend startup.

Main loop writes carry `ifVersion`. A write that lost to a newer one changes nothing, and its result is dropped. The `router` object in the hook holds the rest: turn configs, classifier clients, the goal and unwritten rows. A reload starts it over.

### `$.store` keys

`$.store` is one JSON file for all sessions of the plugin.

A session reads its mode at its start and in each turn, and then writes `seen:<day>:<session>` (the UTC day) once a day. A start's pruning lists the keys again before each delete and leaves the choices of a session so named today or yesterday, so a resume during the pruning keeps them. The choices themselves are not written again, so a change made meanwhile is not lost.

| Key | Content | Lifetime |
| --- | --- | --- |
| `mode:<session>` | Routing on or off | The newest 100 stay, and those of sessions with a `seen:` key of today or yesterday |
| `routing-mode:<session>` | `/router mode` | Until `/router mode default` or `/router use`; else as `mode:` |
| `setup-use:<session>` | The setup the session uses | Until `/router use profile`; else as `mode:` |
| `seen:<day>:<session>` | Nothing: the session started or ran a turn that day | Deleted by a start once older than yesterday |
| `setups:v1:<hash>` | Setups saved with `/router save`, for one profile folder and provider | Until `/router forget` |
| `project-routing:v1:<hash>` | Pane and command overrides for one project | Until cleared |
| `holds/<account>` | An account hold | Until an answer, a release or a newer hold |
| `usage:v1:<session>` | Priced replies by day | 400 days, 1,000 other sessions |
| `subagents:v1:<session>` | Subagent counts by day | 400 days |
| `consults:v1:<session>` | Consultation counts and costs by local day, recent calls and pending follow-ups | Same retention, folding and reset rules as usage |
| `activity:goals:v1:<session>` | Goal and tool counts | Until **Delete history** |
| `activity:metrics:v1:<session>` | Latency, unpriced and cheaper-move counts | Until **Delete history** |
| `<prefix>archive:<session>` | Folded records of finished sessions | As its kind |
| `decisions:v1:<session>` | The newest 60 decision rows | 30 days, 20 other sessions |
| `trace:v3:<session>` | Shadow trace, with `:aside` added while the session's own record is unreadable | [Evaluation](evaluation.md#traces-and-replay) |
| `cache:learned:v1` | Learned hit rates of automatic caches, 24 models at most, written when a turn that learned something completes | Permanent |
| `savings:reset:v1` | Time of the last **Delete history** | Permanent |
| `ledger:fold:v1` | Lease for folding | 2 minutes |
| `band:detail`, `route:line`, `usage:period` | UI preferences | Permanent |
| `notice:unavailable:<cause>` | Time of the last warning toast | Limits the toast to once in 24 hours |

`savings:v1:<session>` and `activity:stats:v1` are older records. Router only reads the first, and **Delete history** removes both.

### Store rules

- **One writer per key.** Each session writes only its own records. The view adds up all sessions.
- **No compare-and-set.** Holds and project overrides have several writers. The last write wins. Save and Undo compare the record first, but two sessions can still overlap.
- **Reads are slow.** Every call reads the whole file, and one plugin's calls run one at a time. Bulk reads go 20 keys at a time.
- **Reset marker.** **Delete history** writes the marker first. A record that started before it reads as empty, even if its delete has not run.
- **Folding.** After a start, one session with the lease folds settled records into its archive, 10 at a time. Settled means no recorded day in the last 30. The archive lists what it took until the deletes finish, so readers count each record once.
- **Checked before a write.** A fold in another session can take this session's record. Router reads the record again when that is possible. A folded record starts over.

### What resets what

| Event | Route and votes | Cache observations | Goal |
| --- | --- | --- | --- |
| `/clear` | New loop | New loop | Cleared |
| Compaction, rewind, branch | Votes and checkpoints clear. The running turn keeps its route or pin | Cleared | Cleared |
| Change to or from `auto` | Engine state clears | Kept | Cleared |
| `/router off` | Kept for `table` and `shadow`, dropped for `auto` | Kept | Kept |
| Hot reload | Kept for the same policy. An Auto policy change resets votes but preserves an active pin or fallback. | Kept | Cleared |

A compaction or rewind keeps the model holds.

## Subagents

A subagent gets one model, in `agent.spawn`, before its cache exists. Its steps pass unchanged, because a switch between steps writes its context into a cold cache.

```mermaid
flowchart LR
  E["agent.spawn"] --> P{"passReason"}
  P -->|"fork, workflow, explicit,<br/>teammate, unlisted,<br/>pinned, unknown,<br/>self-routed"| K["Claude Code's<br/>model"]
  P -->|"none"| T{"Type route"}
  T -->|"models key"| M["That model"]
  T -->|"classify"| C["Classifier"]
  C -->|"no advice"| K2["Claude Code's<br/>model"]
  C -->|"answer"| L["light, standard<br/>or heavy"]
  classDef core fill:#ecfdf5,stroke:#059669,color:#064e3b
  classDef stay fill:#f1f5f9,stroke:#64748b,color:#0f172a
  class M,L core
  class K,K2 stay
```

- **Order.** `subagents.types` decides first. An unlisted built-in passes, because its definition is not readable. Any other agent is classified unless its definition pins a model.
- **Definition.** The hook reads the agent file once per type and session: the plugin's `agents/`, or the project's `.claude/agents` and then the profile's `agents`. If matches disagree, the reason is `unknown`.
- **Answer.** `heavy` needs `P(high)` at `heavyMass`. An accepted `explore` activity or tier `micro` gives `light`. Everything else gives `standard`.
- **Deadline.** The classifier's own, but at most 3 seconds, because the agent waits for it.
- **Client.** Spawns have their own failure count and pause, and no in-flight limit. Parallel spawns all get an answer.
- **Claude Code's model stays** if `availableModels` blocks the pick, settings cannot be read, or the pick is held out.
- **Full IDs.** Router sends the configured model ID, not a family alias.
- **Resume.** A resumed agent keeps its first model.

Each routed or passed spawn gets a record. Its replies are priced on the model that ran and on an estimate of Claude Code's pick (`coreModelOf`). A second spawn of the same type within 10 minutes counts as a respawn. [Subagent routing](configuration.md#subagent-routing) owns the settings.

## Consultant

The consultant is off by default. A consultation is one tool-less request for advice from another model. When Router uses the advice, it keeps the main model and can raise its effort. See the [Stage 4 evidence](reports/consultant-stage4.md) for the measured results and their limits.

### When Router asks

Routing and the trigger must be on in Table or Auto. Shadow does not consult. An eligible move is to a different physical model with a higher configured strength. Without `strength` on both models no move qualifies. Pins, keywords, effort overrides, forced moves, fallbacks and downgrades do not qualify. The adviser must be a different model from the main model. It must be allowed by Claude Code and not held.

Router does not consult when no stronger route is available, even with a named adviser: there is no move for the advice to replace. A named `consultant.model` changes only who advises on an upgrade, and it must be stronger than the main model.

| Trigger | Hook | Limit |
| --- | --- | --- |
| Hard prompt | `prompt.submit` | Once per new, nonempty prompt from the composer, bridge or SDK. Commands, metadata and prompts already in a turn do not qualify. The first `turn.step` can reuse the early classifier result if the inputs still match. It prices the route again after the wait, because a cache can cool while the adviser answers. |
| Repeated failure | `classic.PostToolBatch` | At the normal escalation threshold, Router matches a failed foreground Bash command against the main turn's tool IDs. It asks at most once for the same failure occurrence. A started call counts even if it is stopped. If the failure repeats after advice, normal escalation applies. |

When the feature is off, `prompt.submit` and `classic.PostToolBatch` make no early decision and no extra read for it. Usage and `/router report` still read the consultation records, so a past history stays visible. An interactive session also needs a surface on which Router can show the waiting row.

```mermaid
flowchart TD
  E["Normal route decision"] --> Q{"Eligible to ask?"}
  Q -->|"no"| R["Use the normal route"]
  Q -->|"yes"| B["Check limits<br/>Build the packet"]
  B -->|"skip"| R2["Use the normal route"]
  B -->|"ask"| C["Tool-less completion"]
  C -->|"advice"| H["Attach advice<br/>Keep main model"]
  C -->|"skip or failure"| F["Normal route<br/>if still active"]
  classDef core fill:#ecfdf5,stroke:#059669,color:#064e3b
  classDef ext fill:#eef2ff,stroke:#6366f1,color:#1e1b4b
  classDef stay fill:#f1f5f9,stroke:#64748b,color:#0f172a
  class E,Q,B core
  class C ext
  class R,R2,H,F stay
```

### Price and frequency

Router estimates the extra cache cost of a switch and return over a warm read. It multiplies the current context estimate by the sum of the premiums for the two models. The estimate is the largest of the transcript estimate, the observed context and the previous request's input plus output, so a resumed session is priced before its first request. With no known size Router skips the call as `unavailable`. Each premium is at least zero. Router prices both legs with `ratesAt`, which accounts for context size and off-peak prices.

| Cache policy | Extra price per token for that leg |
| --- | --- |
| `explicit` | Cache-write price minus cache-read price. Use the observed lifetime, or the cheapest configured write when it is unknown. |
| `automatic` | Uncached input price minus cache-read price for the lost read. |
| `disabled` | Zero. There is no warm cache to lose. |

Advice cost is estimated input plus expected output. Router estimates input from the profile's observed UTF-8 bytes per token. It starts at one byte per token. For output it uses the profile's median from past consultations or starts at 6,600 tokens from Stage 4. The request limit accounts for the host's thinking allowance, completion ceiling and the consultant's context window. The estimate must be strictly below the switch cost and leave enough room for the expected reply. A model with a lower output ceiling can still reject the call.

With `switchWhen: "cost"`, Router adds the estimated next call to this session's recent call costs. It uses an estimate for a past call when usage is missing. If the total exceeds the switch cost, Router uses the normal route. The window uses the current model's cache lifetime. For an explicit cache it uses the observed lifetime or the configured five-minute entry. For an automatic cache it uses the configured lifetime less the warm margin. If no usable lifetime is known, the window starts at the last main-model move.

The count rule uses its own time window. It counts calls that started, including calls you skipped after they began. A skip before a call does not count. See [configuration](configuration.md#consultant) for the available rules.

### Context and delivery

Router calls `$.model.complete` once without tools. It sends read-only adviser instructions, a note about the main model, effort and trigger, and the current prompt. A failure in a turn that began with routing off has no current prompt field: Router kept only a clipped copy of that prompt, and sends no clipped copy as the current prompt. The prompt can still appear, masked, among the recent prompts taken from the transcript. For a failure it adds the command, the tail of its output and any recent successful edits that fit. It adds trimmed recent user prompts and project-relative paths from Read and edit calls. It then adds current file contents. It takes the newest evidence first within the packet limit.

Router always masks the current and recent prompts, command and output with the classifier's secret patterns. It rejects secret-like paths, binary files and file text that matches those patterns. It checks that each file is inside the project root and that its resolved path, size and modification time still match after the read. It rejects symbolic links. Edits with secret-like text are omitted.

Router does not send images or the full conversation. Pattern checks can miss secrets. Do not enable the consultant for work that must not share these inputs with its model.

Before a hard turn, Router attaches advice to `prompt.submit` context. On failure, it attaches advice as `classic.PostToolBatch` additional context. Claude Code stores the attached text in its transcript. Router labels it unchecked. The main turn keeps the current model and uses the highest supported effort among its current effort and configured routes up to the chosen tier.

Router checks the remaining hook budget before calling. In the [floor probes](reports/consultant-stage4.md#claude-code-api-probes), time spent waiting for the completion did not count against that budget. A new user prompt cancels a consultation still waiting on the prior prompt. See the [waiting controls](user-guide.md#consultant) for the difference between Skip and Esc.

### Outcomes and records

| Outcome | Meaning |
| --- | --- |
| `advice` | Advice attached. The follow-up starts as `pending` and settles at the end of the advised turn: `held` if no main request to a stronger model ran after the advice in that turn, `switched` if one did, or `unseen` if no main request ran or a model it used has no `strength` to compare. |
| `skipped:cheaper\|frequent\|budget\|user\|unavailable` | Router did not use advice. It follows the normal decision. `skipped:user` covers **Skip** and a newer prompt that stops a running consultation. |
| `failed:timeout\|error\|empty` | No usable reply came back. Router follows the normal decision. |
| `failed:stopped` | The host stopped the request while the adviser was running, for example Esc or a compaction. |
| `failed:unattached` | The adviser answered, but Router could not attach the advice. For example, another prompt hook removed the context or dropped the prompt, or a newer prompt arrived while Router was recording the answer. |

A newer prompt that arrives before the adviser call starts cancels the consultation without an outcome: nothing was sent and nothing is billed.

Router keeps its copy of the advice for the pane and route line in session memory. Consultation records and logs contain no prompts, advice or file names. The ledger groups daily counts, costs, tokens and duration by trigger, model and effort. It also keeps recent calls for the frequency check and pending follow-ups, independent of the bounded decision list.

The `consult` rows in `decisions:v1` link outcomes to turns. They hold the trigger, model, effort, outcome, follow-up, duration, token counts and cost. The `router consult` debug line records the trigger, model, effort, initial outcome, duration, cost and main context size. One more line, `router consult {"outcome":"skipped:unavailable","reason":"missing-strength",…}`, appears once per session when a routed model has no `strength`; it names the model aliases, is not a consultation and is not counted in Usage. Router records only what it observed: it does not estimate what a move would have cost. See [evaluation](evaluation.md#consultant-in-the-session-report) for the reported counts and costs.

## Failure handling

Router fails open. If it cannot decide, the request goes out as Claude Code built it. A request that went out is not sent twice, except on [probation](#probation-and-re-runs).

| Failure | Behavior |
| --- | --- |
| Old Claude Code, gateway settings, bad router file | Routing is unavailable. One toast a day per cause |
| Settings cannot be read | The step passes unchanged, because an `availableModels` list may exist |
| Transcript cannot be read at the first step | The step passes unchanged. The next step decides |
| Transcript cannot be read later | The route stays |
| A decision throws or loses its write | The step passes unchanged. The next step decides |
| The hook throws before the request | The step passes unchanged |
| The hook throws after the request | The error passes on |
| `auto` finds no route, and `autoUse` forbids the session model | The step ends with a message. No request goes out |
| Claude Code falls back to another model | The rest of the turn stays native. The next turn routes |
| Spawn hook fails | The agent starts with Claude Code's model |
| Consultation returns no usable advice | Follow the [normal routing decision](#outcomes-and-records) if the turn is still active |
| Count or decision write fails | That turn's rows can be lost. The turn continues |

### Classifier failures

| Limit | Value |
| --- | --- |
| Deadline, with the retry | The classifier's `timeoutMs` |
| Retry | One, after 100 ms, for a network error or status 408, 429, 500, 502, 503, 504. `Retry-After` counts if it fits |
| Pause | 60 seconds after 3 failures in a row. After it, one more failure pauses again |
| In flight | One request for turns and one for reviews, per classifier |
| Ollama activity request | Sent if 300 ms remain. One attempt. Its failure does not count |

| Error | Counts to the pause | Counts to an outage |
| --- | --- | --- |
| `timeout`, `http`, `auth`, `malformed`, `unreachable` | Yes | Yes |
| `policy` (network policy refused) | No | Yes |
| `busy` | No | Yes |
| `paused` | No | Yes, at once |
| `missing-key`, `missing-account`, `cancelled` | No | No |

After a deadline, the HTTP call itself still runs, because the host has no abort option. The slot stays `busy` until the call settles. Reviews and turns use separate clients, so a late review never blocks a turn. Changing the classifier starts its count from zero.

**Outage.** One turn without advice keeps the running route. After three such turns in a row (`NO_ADVICE_TURNS`), the next one runs the session's model with reason `classifier-unavailable`. A paused classifier does this at once. Any advice ends the count. Pins and the errors in the last table row leave it unchanged. Reviews do not count.

The engine's own decision stands in these cases:

- The turn has a keyword.
- The session model is held out, ineligible or excluded by `autoUse`.
- A model with its own history is involved.
- The context is too full for the session model.

The next advised turn starts from the session model.

### API failures and holds

`StopFailure` reports an error word and sometimes a text. `classifyFailure` in `lib/failover.mjs` tries the plan readings first, then the text, then the word.

| Kind | Evidence | Holds | Length |
| --- | --- | --- | --- |
| `window` | `rate_limit` on the Claude plan, with a window at 100% | Account | Until the window resets plus 1 minute, at most 7 days |
| `calendar` | The text names a spend limit | Account | Until the configured reset day, else 1 day |
| `balance` | `billing_error`, or the text names credits or a balance | Account | Until an answer or a release |
| `availability` | `rate_limit`, `overloaded` | Model | 5 minutes |
| `availability` | `server_error` | Model | 2 minutes |
| `availability` | `model_not_found` | Model | 60 minutes |

- An `availability` hold doubles with each failed retry, up to 60 minutes. A reply from the model ends the streak.
- Other errors hold nothing, because another model does not help. So does a `server_error` whose text shows a sleep, a lost or refused connection, DNS or TLS (`localFailure` in `lib/failover.mjs`). It also undoes the model hold that a retry in the same turn renewed, unless the stand-in answered (`undoRenewedHold`).
- A text that names a plan window is never read as a spend limit.
- A model hold lives in `loop.held`. An account hold lives in `$.store`, so every session sees it from its next turn.
- A reply from a held account ends its hold.

Every engine writes holds. `table` and `shadow` replace a held route with the first usable entry of its `fallbacks` chain, then with the nearest usable tier. The stand-in serves one turn and changes no votes. `auto` excludes held models from its candidates.

### Probation and re-runs

**Probe.** A `calendar` or `balance` hold can end early. After 1 hour, the next main request to the account is a probe. Each failed probe doubles the wait, up to a day.

**Second request.** With `table` and `shadow`, a step is sent once more if its model was on probation and no reply came. Probation means that a probe was due or an `availability` hold ended with no reply since. The second request goes to a stand-in that fits. A step does not see why a request failed, so any other failure ends the turn.

**Re-run.** If an API error ended a main turn and something is held, or a sleep or lost connection cut it off, Router submits a new prompt that continues the task. It needs an unheld, compatible model. It stops after two in a row. `StopFailure` and `turn.complete` arrive in either order, so the second one starts the re-run.

[When a model fails](user-guide.md#when-a-model-fails) describes what the user sees. [Accounts and fallback chains](configuration.md#accounts-and-fallback-chains) has the settings.

## Cache and cost

Every dollar figure is a list-price estimate. Classifier calls are not included. Claude Code's `/cost` owns the total.

| Question | Rule in `lib/cost.mjs` |
| --- | --- |
| Which cache | The model ID without `[1m]`, plus the effort if efforts do not share a cache |
| Do efforts share a cache | Yes for the models in `EFFORT_SHARED_CACHE`, unless the session uses Bedrock, Vertex, Foundry or `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS`. `cache.effortScope` overrides this |
| Which policy | `cachePolicy`: the model's own `cache`, then the profile's |
| How big is the prefix | Cache read plus cache write tokens of the last reply from that model |
| Is it warm | For the lifetime the entry was written under, 5 minutes or 1 hour, less a 30-second margin |
| Which rates | `ratesAt`: list price, times `longContext` above its threshold, times `offPeak` outside peak hours |
| What a switch costs | The candidate's highest input bound minus the current route's lowest |
| When it pays back | Cache-read and output savings over `downgradeHorizonTurns` |
| When advice costs less | [Consultant price and frequency rules](#price-and-frequency) |

- A substituted model gets no cache credit for the requested route.
- If a request is under 80% of the last one's size, all cache observations are dropped.
- `cache.mode: automatic` has no write premium and no assumed lifetime. `disabled` prices all input uncached.
- A switch between two `automatic` caches has no payback estimate. Next to an `explicit` cache, an `automatic` one costs a full miss on the first turn and cache reads after it.
- When your model has an `explicit` cache, tokens that another provider's cache missed count as tokens your cache would have read or written. When your model's cache is `automatic`, only replies on your own route compare.
- Usage does not split five-minute and one-hour writes. `sessionCacheTtl` in `lib/savings.mjs` takes the lifetime Claude Code reports for the main conversation (`usage().promptCache.ttl`) and, on a build that does not report one, follows Claude Code's own rule. Router reads the lifetime once per main reply and uses it for both cache warmth and pricing.

After each reply, `compareModels` prices the same tokens on every configured model with one simulated cache per model. `costs.mjs` turns the result into the one figure that every readout shows. [Evaluation](evaluation.md#routing-vs-no-routing) explains the method, and [Cache behavior](configuration.md#cache-behavior) the settings.

## Claude Code engine facts

These facts limit the design. "Types" is the declaration file that Claude Code writes to `.claude-plugin/types/` when it loads a local plugin. The copy checked was written by 2.1.296. Result files are in `experiments/mod-router/results/`.

| Fact | Consequence | Observed in |
| --- | --- | --- |
| The engine does not follow `$` across an import | All `$` code is in one file | Hook file header, `claude plugin validate` |
| All `$.state` reads of one dispatch see one moment | `router.view` caches writes | Types |
| `$.state` writes fail while `ui.render` draws | Renderers write nothing | Types |
| A hook has 10 seconds of its own time. `$` calls are free, but `$.clock.sleep` is not | Spawn deadline of 3 seconds | Types, `agent-spawn-probe.json` |
| `$.http.fetch` has no abort option | One request in flight | Types |
| After a reload, pending calls closed in 24.7 to 31.6 seconds | The slot can stay busy that long | `persistent-unload`, `-reload` and `-replace-acceptance.json` (2.1.289) |
| `$.store` is one JSON file of at most 4 MiB | Bounded records, folding | Types |
| `/clear` fires `session.end` but no `session.start` | Routing starts on | Types, `persistent-clear-acceptance.json` |
| `turn.start` also fires for subagents | The hook checks `agentId` | Hook comment (2.1.321) |
| A failed step returns `stopReason: null` and no usage | It cannot name the cause | Types |
| `StopFailure` names no model and no retry time | The hook keeps the last requested model | Types |
| `StopFailure` and `turn.complete` come in either order | Both can start a re-run | Hook comment, `test/hook-failover.test.mjs` |
| A spawn hook's model beats frontmatter and `CLAUDE_CODE_SUBAGENT_MODEL`, unless `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` applies | Record the model the host reports | `agent-spawn-probe.json` (2.1.296; without force) |
| Frontmatter is not in the spawn input | The hook reads the agent file | `agent-spawn-probe.json` |
| A model change for a workflow agent applies from 2.1.321. On 2.1.296 it did not | `workflow-subagent` can be routed | Comment in `lib/subagents.mjs` |
| Claude Code keeps a turn's first effort on later steps of 5.x Claude models | The router holds the turn's effort on those steps (`lib/wire-effort.mjs`) | [Known limits](routing.md#known-limits) |

## Deployment

The plugin ships `hooks/`, `lib/`, `types/`, the docs and some scripts. It has no runtime dependencies, starts no process and opens no port. Load only one copy in a session.

- The minimum Claude Code version is `MIN_CLAUDE_CODE` in `lib/config.mjs`. An older version makes routing unavailable.
- `CLAUDE_ROUTER_PROVIDER` selects the profile at session start. If the file for a named provider is missing, routing is unavailable. It never falls back to another file.
- A change to a profile or project file needs a plugin reload or a new session.
- Node.js is needed only for development and the scripts.

[Update or stop](user-guide.md#update-or-stop) has the user steps. [Contributing](../CONTRIBUTING.md#set-up-and-commands) has the development setup.
