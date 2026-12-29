# Evaluation

This page lists the checks that exist, what each one shows, and what it cannot show. It also explains how to export traces and replay them offline.

The [coding agent routing report](reports/routing-benchmark.md) compares costs and test results for a Go ledger. The trials do not isolate the effect of routing on cost or quality.

## What is measured

| Question                                    | What exists                                                                  | What it shows                                      | What it does not show                              |
| ------------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------------------------- |
| Did routing cost less than no routing?      | [Routing vs no routing](#routing-vs-no-routing) in the pane                  | A list-price estimate on your own tokens           | Answer quality, output length, bills               |
| Does the activity label fit the work?       | [Tool agreement](#tool-agreement) and the [probe set](#activity-probe-set)   | Whether a turn's tools fit the label               | Accuracy on real work, routing quality             |
| Would Auto choose differently from Table?   | [Shadow rows](#shadow-agreement) and [replay](#traces-and-replay)            | One-step disagreement, conditional price ranges    | Quality, savings, a real Auto session              |
| Does a provider accept the routed requests? | [Provider checks](#provider-checks) and the [evidence index](../experiments/mod-router/README.md) | Request shapes and usage counters on small synthetic prompts | Cache hit rate, repository quality, savings |
| Do subagent moves pay off?                  | [Subagent routing](#subagent-routing) counts in the pane                     | Counts and list-price comparisons                  | Quality. No result over time exists                |
| Does advice help without a model switch? | [Stage 4 consultant experiment](reports/consultant-stage4.md) | Pass counts and list-price equivalents on one scenario | The quality of Router's tool-less consultant or general savings |
| Which routes passed the hard tasks? | [Go ledger experiments](reports/routing-benchmark.md#stage-4-hard-tasks-in-a-long-session) | Results for two hard tasks and the cost of each session | A general quality advantage or measured savings |
| Is Auto as good as Table?                   | Nothing. A [harness](#benchmark-harness) and a [plan](plans/paired-benchmark.md) exist | Nothing                                            | The plan has not run and is not authorized         |
| Did the first gateway save money?           | [Historical gateway experiment](#historical-gateway-experiment)              | One developer, 26 sessions, list prices            | Anything about the native Mod                      |

All costs on this page are list-price estimates. On a Claude plan they stand for quota, not cash.

## Routing vs no routing

The pane compares what routed replies cost with what the same tokens cost without the router. It answers one question: at list prices, did routing spend more or less for this work. It does not say whether the answers were as good. The [user guide](user-guide.md#compare-routing-with-no-routing) shows where to read it.

Method, per main reply that routing chose:

| Term     | How it is priced                                                                                                      |
| -------- | --------------------------------------------------------------------------------------------------------------------- |
| Routed   | The usage Claude reported (uncached input, cache read, cache write, output) on the model that served the reply         |
| Yours    | The same tokens on the model `/model` selected, at the session effort, with a simulated cache that never switched     |
| Parts    | Model price (cheaper or stronger than yours) plus the cache cost of switches. They sum to the difference              |
| Subagent | Its own tokens on the routed model, and on the model Claude Code would have used                                      |
| Consultant | Reported usage on the adviser model. The unrouted side has no consultant request. |

Rules:

- A session that stays on your model and effort has no main-reply savings. Consultant calls can still add to the routed total.
- Prices come from `ratesAt`, so a model with a long-context multiplier is priced with it on a long prompt.
- Cache writes use the lifetime Claude Code gives the main conversation. [Cache and cost](architecture.md#cache-and-cost) lists the rules in order.
- Each turn uses the routing settings frozen for it, including [project settings](configuration.md#project-routing-settings). A pane save changes later turns only.

Limits:

| Limit                      | Effect                                                                                              |
| -------------------------- | --------------------------------------------------------------------------------------------------- |
| Output length is held same | A stronger model may write less or need fewer tool steps. The readout cannot see either              |
| Quality is not measured    | A saving bought with worse answers reads the same                                                   |
| Your cache is simulated    | A session billed at five minutes but priced at one hour reads too much cache on your side           |
| Older builds guess TTL     | Without `promptCache`, a one-hour account that reports no plan windows is priced at five minutes     |
| Effort-only moves          | Where one cache serves all efforts, the move reads $0.00. Other providers show cache writes         |
| Uncounted calls            | Classifier charges, routing-off replies, titles, compaction and server-side tools. `/cost` has them |
| Concurrent writers         | Claude Code's store has no atomic update, so two processes can lose one turn of a record            |

Tests: `test/savings.test.mjs`, `test/hook-usage.test.mjs`, `test/usage.test.mjs`, `test/usage-view.test.mjs` and `test/savings-view.test.mjs`. They cover a saving session, a costlier session, equal routes at $0.00, cache expiry, compaction, model and effort changes, an unpriced model, a damaged store and two sessions that finish together.

Two live sessions on 2026-10-10 matched Claude's own cost within rounding. A session with turns pinned to Haiku showed **Routed replies $0.48** against $0.480 reported for 16 replies. A second showed $0.45 against $0.446.

### Subagent routing

The Usage tab's **SUBAGENTS** section counts, for the chosen period:

- **ROUTED**: agents, routed cost, and **vs CC**, the same tokens on the model Claude Code would have used.
- **NOT ROUTED**: spawns that passed through, by reason. This is the share of subagent spend that routing cannot reach.
- Two proxies for quality: requests per agent, and respawns (the same type spawned by the same parent within 10 minutes of a finish).

No result over time exists. A parent can respawn on purpose, and **vs CC** estimates the model Claude Code would pick without the family-alias rule or the `availableModels` substitution.

| Record                                                                                              | What it shows                                                                         |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| [`agent-spawn-probe.json`](../experiments/mod-router/results/agent-spawn-probe.json)                | What `agent.spawn` carries and which model wins, by how the model was chosen          |
| [`subagent-routing-live.json`](../experiments/mod-router/results/subagent-routing-live.json)        | One live `on` run: Explore ran on Haiku, a pinned agent and an explicit `opus` passed |
| [`workflow-subagent-models.json`](../experiments/mod-router/results/workflow-subagent-models.json)  | 22 of 24 workflow subagents in one maintainer session answered on Opus                |

Tests: `test/subagents.test.mjs`, `test/hook-subagents.test.mjs`, `test/usage-view.test.mjs`, `test/hook-band.test.mjs`.

## Activity routing

Activity routing has no measured quality or savings result. Two checks look at the classifier's activity label. Neither measures the routes that follow.

### Tool agreement

Router labels each finished turn from the tools the assistant used. The label costs nothing, and only the bucket and counts are kept. The first matching rule wins.

| Bucket  | Rule                                                                                                        |
| ------- | ----------------------------------------------------------------------------------------------------------- |
| `code`  | An edit tool (`Edit`, `Write`, `MultiEdit`, `NotebookEdit`) on a path that is not a doc path                |
| `docs`  | Edits only to paths ending `.md`, `.mdx`, `.rst` or `.txt`, or under a `docs/` directory                    |
| `shell` | A Bash command that writes file content: output redirect, `tee`, `sed -i`, `perl -i`, `patch`, `git apply` |
| `ops`   | A Bash command that runs something else, such as `git commit`, `rm`, `mv`, `mkdir` or a deploy             |
| `check` | Bash commands that are only checks (`npm test`, `tsc`) or reads                                             |
| `read`  | Other tool use, and Bash commands that only read (`ls`, `grep`, `cat`, `git status`)                        |
| `talk`  | No tool calls                                                                                               |

The classifier's activity agrees with a turn when the bucket is in its allowed set.

| Activity  | Allowed buckets                         |
| --------- | --------------------------------------- |
| `code`    | `code`, `shell`                         |
| `debug`   | `code`, `shell`, `ops`, `check`, `read` |
| `explore` | `read`, `talk`                          |
| `plan`    | `talk`, `read`, `docs`                  |
| `review`  | `read`, `talk`, `check`                 |
| `ops`     | `ops`, `shell`, `check`, `read`         |
| `docs`    | `docs`, `shell`                         |

This is a weak check, not accuracy or quality:

- A task goal can stay `code` while a step only runs tests.
- A subagent's edits never reach the main transcript. A turn that delegates coding reads as `read`, so `code` agreement is low for delegated work.
- A shell write could be code, docs or routine work, so it agrees with every activity that may produce it. The check cannot catch a cheap route on shell-written code.
- A Bash command counts as read-only only when every part of the pipeline is on a short list of readers. Redirects, command substitution and `find` with `-exec` or `-delete` are not read-only.
- The pane counts only answers that name an activity. `uncertain` and no answer never agree.

The [user guide](user-guide.md#open-the-router-pane) describes the Classifier tab blocks that show these counts.

### Activity probe set

`test/fixtures/activity-probe.json` holds 70 synthetic prompts, ten per activity. They favor boundary cases, such as "fix the deploy script" against "deploy the fix". The set holds no real user text.

```sh
node scripts/probe-activity.mjs [classifier]
```

The script sends each prompt to one classifier as the router would. It needs credentials and a reachable classifier. A paid classifier bills the run, and CI does not run it. It writes accuracy, a confusion matrix, p50 and p95 latency and error counts to `experiments/mod-router/results/activity-probe-<classifier>.json`. It then regenerates `lib/probe-results.mjs`. `npm run probe:results` does only that step. It never prints a key.

Recorded runs, 2026-10-09 and 2026-10-10 (UTC):

| Classifier | Model        |  Correct | p50 latency | p95 latency | Deadline | Result file                                                                                         |
| ---------- | ------------ | -------: | ----------: | ----------: | -------: | --------------------------------------------------------------------------------------------------- |
| Jev        | `jev-1.13.0` | 70 of 70 |      260 ms |      299 ms |  1500 ms | [`activity-probe-jev.json`](../experiments/mod-router/results/activity-probe-jev.json)               |
| OpenAI     | `gpt-6-luna` | 70 of 70 |      161 ms |      286 ms |  3000 ms | [`activity-probe-openai.json`](../experiments/mod-router/results/activity-probe-openai.json)         |
| Clef       | `clef`       | 69 of 70 |      444 ms |      883 ms |  3000 ms | [`activity-probe-clef.json`](../experiments/mod-router/results/activity-probe-clef.json)             |
| Clef Flash | `clef-flash` | 69 of 70 |      470 ms |      874 ms |  3000 ms | [`activity-probe-clef-flash.json`](../experiments/mod-router/results/activity-probe-clef-flash.json) |
| Ollama     | `qwen3.5:9b` | 66 of 70 |     2986 ms |     3483 ms |  5000 ms | [`activity-probe-ollama.json`](../experiments/mod-router/results/activity-probe-ollama.json)         |

Limits:

- The runs used the older turn-activity contract on synthetic prompts. They do not test the goal/phase contract, routing quality or savings.
- Ollama's latency covers two requests. It ran on an Apple M2 Pro laptop.
- A run with no activity answer or no p95 exits with an error and writes no file.
- `policy.activityMass` was not tuned on any classifier. Run the probe before you trust a new one.
- The default Jev model and Clef Omni have no probe result. Their Classifier tab rows show none.

### Goal and phase checks

| Check                                                      | Result                                                                                            |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 24-case synthetic pilot, Sonnet label check                | Agreed with the 24 references. This is model agreement, not human ground truth                    |
| Eight cases through the production Jev 1.14 adapter        | Eight usable answers, seven matched. Not a benchmark of the final release                         |
| [Phase-clarification variant](../experiments/adaptive/phase-manifest.md) | Not measured. No classifier responses exist. No instruction change was promoted     |
| Offline policy comparison (below)                          | Mechanical fixtures only                                                                          |

The results of the first two checks are not checked in.

`node --env-file=/path/to/private.env test/goal-phase-live.mjs --live` runs a billed synthetic check. CI does not run it. Offline tests cover the request, parser, effective route and hook lifecycle.

The comparison runner compares policies on three synthetic catalogs with four requests each. It imports local `lib/*.mjs` and makes no provider or classifier calls. The baseline must be a checkout of commit `0ede690`. The candidate is your checkout.

```sh
node experiments/adaptive/comparison-runner.mjs --baseline /path/to/0ede690-checkout --candidate "$PWD"
```

Recorded synthetic results:

- In the mixed catalog, the balanced below-demand choice moved from four credit requests to four plan requests at equal declared capability.
- A weaker debug capability control stayed on credits.
- In the shared-cache catalog, the step variant added two effort switches and two lower-rated requests. Its modeled price range did not improve.

These are fixtures, not workloads, answer quality or invoices. They do not justify shipping the step override or an automatic effort preference. The manual `/router effort` control is a separate user action. A [task-execution design](plans/paired-benchmark.md#second-design-twelve-tasks-four-arms) exists as a proposal only.

## Provider checks

[Provider defaults](providers.md#built-in-defaults) are starting policies. No check here measures quality or savings per activity for any provider. The [evidence index](../experiments/mod-router/README.md) lists the recorded results, including MiniMax, MiMo and Kimi.

### Compatibility checks

| Check                                              | Result                                                                                      |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Six live requests per provider, 2026-10-28         | HTTP 200 at `low`, `high` and `max` on DeepSeek Flash, GLM-5.3 and GLM-5.3-Flash            |
| Cache counters in that run                         | DeepSeek read 2,688 cache tokens on repeats. z.ai reported zero hits                        |
| `npm run test:providers`                           | Production Mod against a loopback API with synthetic credentials. No paid calls             |
| Custom profiles (OpenRouter, Ollama and others)    | No provider-specific result. A valid file does not show backend compatibility               |

The 2026-10-28 run has no checked-in artifact. It shows accepted request and usage-counter shapes only. It does not show a hit rate, cross-effort cache sharing or quality.

`npm run test:providers` covers provider selection through a `--settings` environment layer, model and effort switches, tool continuations, missing and invalid profiles, and omitted cache-creation counters. On a managed machine, use an environment without the host's managed settings. A temporary `HOME` alone does not exclude machine policy. `CLAUDE_NATIVE_BIN` can point to an isolated launcher.

**Auto policies.** The same loopback test supplies two fixed classifier answers and synthetic capability ratings. Both policies start on Opus at `medium`. On the second turn, classic Auto switches to Haiku at `high`. Effort-first stays on Opus at `xhigh`. The test checks the model and effort on each request, including the tool continuations. It disables experimental betas. It does not measure provider behavior, answer quality, or savings.

**Goal-first startup.** A second loopback pair supplies the same medium code-reasoning answer to both policies. Effort-first starts on Opus at `medium`. Goal-first starts on Opus at `xhigh`. Both take `xhigh` on the second turn. In each run, `/router report` counts four priced replies without another classifier call or model request. These are synthetic responses, unlike the [1.43.0 Go workload](reports/router-1.43.0-go.md).

**Auto selection.** Two local clients run `/router engine auto`, an easy prompt, two hard coding prompts and `/router engine table`. With the development rating, the first hard turn uses Sonnet xhigh and the next uses Opus. With bundled ratings both use Opus. Both cases check the actual model and effort requests on tool steps. The separate [graded screen](reports/stage8-screen.md) stopped after a client update. No candidate result qualified.

**Live four-arm comparison.** [Stage 7](reports/stage7-episode.md#live-four-arm-results) ran the same first 16 ledger turns on native Sonnet, Sonnet-only Table, Session Auto and Episode Auto. All four passed the concurrency checkpoint. Sonnet-only Table used the least time and Claude list-price equivalent. One task and one run per arm cannot establish a general advantage.

**Episode routing.** The [Stage 7 checks](reports/stage7-episode.md) compare Session and Episode on identical split classifier votes and on a scripted promotion. The loopback server asks the real client to run a fixed local Node test. After nine Opus requests, Episode returns to Sonnet with caching disabled but stays on Opus with explicit caching. These checks verify dispatch, not provider quality or savings.

**Long-context ledger.** [Stage 6](reports/stage6-ledger.md) ran 60 turns each on released effort-first and the session candidate. Both escalated to Opus once, passed 35/35 checks and never returned. The native arm has only 54 verified turns. The report separates the shared prefix, complete routed sessions and a modeled round trip.

**Multi-turn session pilot.** [Native vs 1.43 vs Session Auto](reports/router-2-session-pilot.md) covered 18 four-turn conversations and 36 passing code checks. Requested effort differed, but all replies came from Sonnet. Diagnostic commands entered the routed histories, so the cost and time comparisons are exploratory.

**Live Go pilot.** [All 24 public development sessions passed](reports/router-2-go-pilot.md), but every Jev answer selected the same tier, goal and phase. No session exercised the extra startup effort. This was not an independent quality comparison.

**Six configurations.** The [candidate rehearsal](reports/router-2-rehearsal.md) checks 48 fresh sessions per client. It verifies the loaded checkout, the initial model request, tool continuation and session report. A separate container run checks the public Go tests with good and broken solutions. These checks do not grade an agent.

**Native fallback into a spend cap.** With the real engine and a loopback API, a synthetic Sol request refused with HTTP 404 reaches Sonnet through `--fallback-model`. Sonnet's HTTP 429 spend-limit error then ends the turn. A separate Claude Code 2.1.332 probe used HTTP 529 for Sol. Print and terminal modes both showed the Sonnet step with no usage and a null `stopReason`. The turn then ended with `reason: "error"`.

In both modes, `cc-plugin-sec-default` bypassed the router's user-tier `classic.StopFailure` hook. Router recorded no hold, and the next prompt hit Sol and Sonnet again.

`test/failover-native.test.ts` supplies `classic.StopFailure` itself. It verifies that Router attributes the spend cap to Sonnet, holds the account, and routes the next turn to an allowed model on another account. It does not show that Claude Code delivers either event in a live provider cascade.

## Traces and replay

Shadow mode records what Auto would have done beside what Table did. A trace lets you replay those turns offline. Neither is a live Auto session.

### Shadow agreement

`routingEngine: "shadow"` records a demand and a target proposal for each decision, against the route the table used. It does not run the proposal. These [rows](auto-engine.md#shadow-rows) are not replay traces.

To count agreement:

1. Take `start` and `review` rows with `engine: "shadow"`. A merged review row counts `n` times.
2. Compare `alt.serve` with `route`, never `alt.route`. `alt.serve` names a models key and `route` a model ID, so map `opus@xhigh` through `models.opus.id`. `session` means a route that sends no effort.
3. Drop rows with no `alt.serve` and rows with no `alt.incumbentCap`. Report how many each rule removed.
4. Split by `alt.profile` and by `mode`. Report pinned rows (`pinned: true`) apart, because a pin passes no move gate.

`alt.move` says why a disagreement held or moved. `alt.blocked` names the hard constraint that kept a capable candidate out. Agreement is a one-step comparison. It is not a forecast of an Auto session, a quality result or a savings result.

The Now pane's `shadow agrees` count is a quick reading. It keeps rows with no `alt.incumbentCap`, pools profiles, modes and pins, and covers this session only.

### Export and replay

```mermaid
flowchart TD
  A["Fresh session<br/>Shadow engine"]:::core --> B["/router<br/>trace export"]:::core
  B --> C["router-traces.json<br/>+ dated files"]:::store
  C --> D["replay-traces.mjs"]:::ext
  D --> E["1 Table fidelity"]:::core
  E --> F["2 Evidence check"]:::core
  F --> G["3 Simulated Auto<br/>report JSON"]:::store
  E -.->|mismatch| X["status blocked<br/>exit 1"]:::stay
  F -.->|missing facts| X
  classDef core fill:#ecfdf5,stroke:#059669,color:#064e3b
  classDef ext fill:#eef2ff,stroke:#6366f1,color:#1e1b4b
  classDef store fill:#fff7ed,stroke:#ea580c,color:#431407
  classDef stay fill:#f1f5f9,stroke:#64748b,color:#0f172a
```

1. Start a fresh conversation, then run `/router engine shadow`. Enabling Shadow mid-history gives an incomplete trace.
2. Run the turns you want included.
3. Run `/router trace export`. It writes or updates `router-traces.json` beside the selected profile's router config. It skips and counts unreadable trace records without deleting them. A session whose own record is unreadable records its new events in a second one, `trace:v3:<session>:aside`, and the export includes it as the same session. Table turns record no trace, but export still works on stored traces.
4. Keep every `router-traces-*.json` rollover file. A new dated file takes the snapshot when the main file would pass 3 MiB.
5. From a source checkout, replay all export files:

```sh
node scripts/replay-traces.mjs /path/to/router-traces.json /path/to/router-traces-*.json > replay-report.json
node scripts/replay-traces.mjs --reversal-window 3 test/fixtures/replay-traces.json
node --test test/replay.test.mjs
```

Omit the glob when no rollover file exists. The second command uses synthetic data. `--reversal-window N` sets how many main turns an A to B to A move may span to count as a reversal (default 3).

Replay reads only the files you name and prints an anonymous JSON report. It does not read or change router configuration. The npm package does not include it. Exports hold no text, but they do hold routing metadata such as model IDs and usage counters. Treat them as local data. **Delete history** clears stored traces. Existing export files stay yours, because the host has no unlink call.

Replay works in four steps:

1. It merges sessions. It keeps usable capped prefixes and counts omitted turns.
2. It replays the table from the initial header and compares every recorded decision and request. An unexplained mismatch blocks the report.
3. It checks that the evidence Auto needs is present.
4. It simulates Auto with its own votes, incumbent, cache and move cursors. Explicit `/router effort up|down` requests replay as interventions, not Auto choices.

Output is split by the mode active on each request. There is no forced-mode option.

Recording keeps traces for 30 days, 512 KiB per session and 1 MiB in total. On one profile's recorded sessions, a session held about 1,600 requests.

### What makes a trace unusable

A capped or cut-short trace stays usable. Replay covers the turns it holds.

| Event                                                              | Result                                                       |
| ------------------------------------------------------------------ | ------------------------------------------------------------ |
| The session reaches 512 KiB                                        | That turn and later turns are left out and counted as capped |
| Reload (`/reload-plugins`, plugin update) or resume (`--continue`) | Recording stops. Later turns count as capped                 |
| A write is refused or fails                                        | The turn stays in memory and the next flush tries again      |
| A request is interrupted or fails before any reply                 | Recorded as unanswered. Its cost stays unpriced              |
| A turn is still running when the session ends                      | The turn is left out                                         |

These reasons mark the whole session incomplete. Replay excludes it.

| Reason                         | Cause                                                                                         |
| ------------------------------ | --------------------------------------------------------------------------------------------- |
| `mid-session`                  | Recording began after the session: late switch to Shadow, a resume with no stored trace, or unreadable history |
| `gap`                          | A main step went out with no record, or a state write was lost                                |
| `mode-gap`                     | A turn ran outside Shadow between recorded turns                                              |
| `aborted`                      | A reply came under another session ID, or a request stopped before it was recorded            |
| `conflict`                     | Another writer's record diverged, or the stored record is unreadable                          |
| `lost-write`, `recorder-error` | The recorder failed, so events may be missing                                                 |
| `store-guard`                  | The initial snapshot alone exceeds the session budget                                         |
| `reset`                        | **Delete history** cleared a trace the session was still writing                              |
| `reload`, `resume`             | The stored record could not be read                                                           |

Once a record is capped, a `gap`, `mode-gap`, `aborted` or recorder failure in the omitted turns does not mark it. A `conflict` or `reset` still does.

A session counts as fresh when its first main request has index 0, no loop or trace is saved, and the normalized history has no assistant message. Startup reminders do not break this. Compaction keeps a trace and adds an explicit reset. `/clear` starts fresh history under a new session ID.

When two exports hold the same recording, a merge keeps the longest compatible prefix and the known taint.

### Read the report

Check `status` first. Then work down this table.

| Field                                                    | Meaning                                                                | How to read it                                                  |
| -------------------------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------- |
| `status`                                                 | `ok` exits 0. `blocked` exits 1 and prints no Auto totals              | A blocked result is not a pass. Read the field that explains it |
| `fidelity.passed`, `fidelity.mismatches`                 | Table replay against the recorded decisions                            | A mismatch means the replay does not match that session        |
| `autoInputIncomplete`, `stopped`                         | Required facts are missing, or a session's Auto replay could not go on | Names the session and reason. Totals are withheld               |
| `coverage.exportCohort`                                  | Sessions and turns captured, and how many are usable                   | A lower bound. Evicted and untraced sessions are not counted    |
| `coverage.capped`, `coverage.explainedExclusions`        | Omitted turns and events, and excluded sessions by reason              | Compare with the reasons above                                  |
| `coverage.historyCompatibility.unverifiedLegacySessions` | Sessions recorded before the snapshot held history restrictions        | Replay cannot check history limits for these                    |
| `exposureDiagnostic`                                     | Sessions and turns per mode against 30, 1,000 and 200                  | Diagnostic only. The gate stays `not-established`               |
| `sessions[].modes.<mode>.table`, `.auto`                 | Requests, effort mix, `conditionalCost`, `byBilling`, `switches`       | Conditional estimates. See the cost fields                      |
| `disagreementByDemandActivity`                           | Requests where Auto's route differs, by demand and activity            | Not a quality measure                                           |
| `explicitEffort`                                         | Requests changed by `/router effort`. Present only if there are any    | Cost and mix include them. Exposure does not                    |

Cost fields:

| Field             | Meaning                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| `conditionalCost` | A minimum and maximum list price for the replayed requests, with priced and unpriced counts          |
| `null` total      | A price or usage record is missing. It is not free. `knownPricedRange` is the priced part only       |
| `byBilling`       | The same cost split into `plan`, `credits` and `unknown`. A plan's API-equivalent price is no charge |
| `switches`        | `moves`, `reversals` (A to B to A inside the window), `oneWay` and `per100Turns`. Pins are not switches |

Limits that always apply:

- Costs freeze the observed prompt and output lengths, timestamps, failures and tool calls. Auto gets its own full-prefix cache simulation with hit and miss bounds and no TTL guarantee.
- Replay uses the capabilities captured in the trace. The four Anthropic preset seeds are policy judgments, not calibrated quality evidence.
- Replay cannot predict a provider's fallback for a different request.
- The report has no session IDs, prompts, tool text, model identifiers or paths. Input errors name the numbered file, not its path.
- Replay cannot find omitted exports or prove where a file came from.

#### Consultant in the session report

The `Consultant:` line in `/router report` shows this session's calls, advice, holds, switches, failures and costs. It lists consultant cost separately from estimated main-reply cost. `Consultant skipped:` lists skip counts by reason. The report does not print prompt or advice text.

In Usage, consultant cost counts in the routed total and in the difference against unrouted. The **Consultant** section shows calls, outcomes, cost and duration. A `held` outcome means no main request to a stronger model ran after the advice in that turn. It does not establish task success. See [consultation outcomes](architecture.md#outcomes-and-records) for the other counts.

## Auto routing gate

`experiments/adaptive/auto-gate.mjs` judges a change to Auto before it ships. It plays 120 seeded sessions through the hook of a checkout, with a test harness, and needs no network or model. Each turn has a hidden need, and the gate compares the routes with that need, with its own prices. It judges which route is picked, not the quality of answers.

```sh
node experiments/adaptive/auto-gate.mjs --root <checkout> [--targets sticky,pending-drop]
```

It checks in this order: validity, guards, quality, targets, cost. The limits are in `auto-gate-baseline.json`, frozen from one base: 2.3.1. Against the base before it, 2.2.2, the maintainer accepted two misses for `classic`, which now leaves a route that is rated too low: 602 late easy turns at high effort with a limit of 600, and a changed route in 3 of 120 sequences, or 13 in `quality`, that the guard does not allow. A target stays open without failing the run unless `--targets` names it. After a change to the gate itself, freeze the base again with `--root <base checkout> --freeze`.

## Benchmark harness

`scripts/benchmark-routing.mjs` is the harness. Its manifest, `test/fixtures/benchmark-routing.json`, holds 24 synthetic expected-output tasks, each with a `json-equal` check. 16 are `development` and 8 are `heldout`. Three development tasks are the smoke set.

These tasks test the harness. They are not calibrated engineering tasks or a quality result. Their activity labels are fixture metadata, not reference classifications.

The harness cannot run the full comparison live, and no such run is authorized. The [paired benchmark plan](plans/paired-benchmark.md) has the proposed engineering tasks, what a full run still needs, and the rule for making Auto the default.

```sh
node scripts/benchmark-routing.mjs --dry-run
node scripts/benchmark-routing.mjs --dry-run --smoke
node --test test/benchmark-routing.test.mjs
```

The dry run prints the manifest's SHA-256, run counts, token and rate assumptions, and a list-price estimate. It uses the built-in catalog's maximum prices through `ratesAt`.

### Installed-release smoke

`node scripts/benchmark-routing.mjs --live --smoke` is the only live path. It bills, so run it only with approval.

- It runs the three development tasks once under `table` and `balanced`.
- It uses the installed release through `zsh -ic` and `claude-mp-work -p`. It loads no checkout plugin.
- The selected profile must stay `table`. `--setting-sources user`, a strict empty MCP config and no tools limit the surface. Init metadata must show exactly one router at the installed user path.
- Each call sets `CLAUDE_CODE_MAX_OUTPUT_TOKENS=512`, one agentic turn and a CLI budget of $0.40. A run reserves $1.20 for three calls in a file under `.pi/`, and the file blocks automatic reruns.
- It hashes the profile before and after each call. It restores the active environment files and checks them after success, failure, timeout or a handled interrupt. A kill signal, a power loss and detached processes are not covered.
- `--live` without `--smoke` always fails with an error.

The recorded [smoke result](../experiments/mod-router/results/benchmark-harness-smoke.json) has three passing checks, 19,298 ms of summed subprocess time and $0.0098816 of CLI-reported price. It ran on installed Router 1.23.1, and its manifest hash matches the current dry run. CLI usage metadata names DeepSeek Flash for two calls and GLM Flash for one. Backend identity is not verified. The result tests harness mechanics only. It says nothing about this checkout, either engine or quality.

Offline tests cover independent directories, output checks, deadlines, output limits, budgets, unknown costs and discordance reporting. The harness checks its own and the manifest's hashes around each child run. Unknown or zero prices stop the run. Reports sum every supplied attempt, failures included. A duplicate attempt in a paired cell is reported as ambiguous and never replaced by a passing rerun. CLI-reported USD can use other rates than the catalog and can omit proxy retries and classifier spend, so real billing stays unknown.

## Historical gateway experiment

These figures come from the first gateway implementation. They do not evaluate the native Mod. The snapshot covers 26 Claude Code sessions and 1,611 requests, from 2026-09-23 09:05 UTC to 2026-09-24 06:00 UTC. Jev advised on 111 prompts.

![Historical gateway model share and configured-price costs](tier-share.svg)

| Scenario                                        | Estimated cost | Difference from router |
| ----------------------------------------------- | -------------: | ---------------------: |
| Always Opus at `xhigh`                          |        $166.26 | Router was 15.5% lower |
| Strongest model selected for each whole session |        $146.54 |  Router was 4.1% lower |
| Gateway router                                  |        $140.55 |                      - |

All scenarios reuse the router's token and output counts and hold output length constant. This is one developer's short trace at list prices, with no quality review. Do not use these values as expected results for the native Mod.

### Historical shadow replay

An aggregate Team-session log from 2026-09-23 to 2026-10-04 was replayed against the native policy. The result is [`trace-evaluation.json`](../experiments/mod-router/results/trace-evaluation.json), from [`trace-eval.mjs`](../experiments/mod-router/scripts/trace-eval.mjs).

| Coverage item                                          |                     Result |
| ------------------------------------------------------ | -------------------------: |
| Team rows                                              | 24,408 across 112 sessions |
| Main-conversation decision rows                        |                     11,619 |
| Main decisions with Jev advice                         |                         37 |
| Advised decisions replayed at both cache-prefix bounds |                    37 of 37 |
| Decisions with a different route or reason             |                      0 of 37 |
| Legacy replay matches of the logged tier and reason    |              1,704 of 1,704 |

- The native and legacy policies gave the same route and reason on all 37 decisions. The replay shows no routing difference and supports no savings claim.
- Eight decisions reached the switching-cost step. Native tax ranged from $0.028660 to $3.471293, and the threshold from 0.860483 to 0.953675. These are next-request estimates, not bills, and they do not add up.
- The old log has cache reads but not uncached input or cache-creation tokens. The replay tried two prefix bounds, cache reads alone and full observed input. Both gave the same result. This is a stability check, not an exact rebuild of native cache state.
- The log holds no failure signatures or pins, so those decisions were excluded.

The script reads a Team `decisions.jsonl` log from the local Claude Code profile and writes the result file. That log is not checked in, so a clone cannot reproduce the run. `node --test experiments/mod-router/scripts/trace-eval.test.mjs` runs the script's tests on synthetic rows.

### Two-provider profile

The explicit two-provider profile ([model-proxy mix](providers.md#mix-anthropic-and-deepseek-with-model-proxy)) has tests for custom-profile validation, switching, bare response-ID normalization and selected-file saves. A scoped native check on 2026-11-01 ran pinned DeepSeek, then Opus, then DeepSeek, with a Read continuation, then an automatic turn. The proxy's [verification report](https://github.com/alexei-led/claude-proxy/blob/main/docs/verification.md#two-provider-integration-for-v013) owns that transport evidence. It shows no routing quality, savings or full-context behavior.
