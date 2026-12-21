# Consultant: ask the stronger model instead of moving to it

Status: approved by the owner on 2026-12-21, in work for 2.1.0. Delete this plan when the feature ships, after its design is in [architecture](../../architecture.md#consultant).

## The idea

When Router would move the main conversation to a stronger model, it asks that model once for advice instead. The main model stays, at a higher effort, so the conversation's prompt cache stays warm. A move writes the whole conversation to the cache twice: once on the stronger model, and again on the way back. A consultation reads only what Router sends it.

Evidence, Stage 4, whole 60-turn sessions with hidden tests (see [the evidence report](../../reports/consultant-stage4.md)):

| Arm, 3 sessions each | Steps passed | List price per session |
| --- | --- | --- |
| Sonnet 5.5 only | 11 of 12 | $4.95 |
| Sonnet 5.5 with an Opus 5.5 xhigh consultant before hard turns | 12 of 12 | $8.22 |
| Opus 5.5 xhigh on hard turns, as Auto does now | 11 of 12 | $12.75 |

The whole-session consultant was a read-only agent with tools. Hook budgets rule out waiting for that agent (see Floor below). This design uses a tool-less `$.model.complete` call instead.

The earlier branched test already used tool-less advice. Its driver (`work/live2/run.py`, `packet()`, `--tools ''`) sent the task, `SPEC.md`, `ISSUES.md` and every non-test Go source file in the ledger package. The advice arm passed 6 of 6 adjusted grades at about 320K tokens of main context. That is the closest tested form of this design. Router's planned packet uses files the session read or changed instead of every source file. The live test in M5 checks the full design.

## Settings

All under `consultant` in router.json, validated in `lib/config.mjs`. The pane saves overrides the same way as other Policy settings.

| Key | Default | Values |
| --- | --- | --- |
| `enabled` | `false` | Opt-in. The pane saves it at once, like Mode |
| `when` | `["hard", "failure"]` | `"hard"`: a prompt whose rating needs a stronger model. `"failure"`: the repeated-failure escalation |
| `model` | `null` | `null` is the model Router would move to. Otherwise a key in `models`, allowed by Claude Code and not held |
| `effort` | `null` | `null` is the effort Router would give that model for this rating. Otherwise `low` to `max`, capped by the model |
| `switchWhen` | `"cost"` | `"cost"`, `{ "count": N, "minutes": M }` set by the user, or `"never"` |
| `timeoutSeconds` | `120` | How long a consultation may run in total. Needed in headless use, where nobody can press Skip |

No other number is fixed in code. Router derives the price of a move, the price of a consultation, the reply limit and the time window from prices, the context and the cache lifetime. The defaults and the one evidence prior are named in `lib/config.mjs` and cited there.

## When Router consults

Eligibility, all of these:

- `enabled`, and the trigger is in `when`.
- The routing engine is Table or Auto, and routing is on. Shadow does not consult.
- Router's decision for this prompt or failure is a move of the main conversation to a stronger model. A same-model effort raise, a move down, a pin, the user's own model choice and a forced route do not count. At the strongest eligible model, an explicitly named `consultant.model` can advise on a hard prompt or an escalation with no stronger route. Those calls avoid no move and do not use the price or `"cost"` frequency gates; the count rule still applies.
- The price rule and the frequency rule allow it (below).
- Nothing was asked yet for this prompt, or for this failing problem.

| Trigger | Where | How often |
| --- | --- | --- |
| Hard prompt | `prompt.submit`, for a prompt that starts a turn: no `turnId`, no command, not `isMeta`, typed by the user. Router runs the turn decision for the submitted text there. The first `turn.step` of that turn reuses the decision and does not ask the classifier again | Once per prompt, before the work starts |
| Repeated failure | `classic.PostToolBatch`, when the failure detector says the engine would escalate now. Reuse the tool-ID matching of the earlier consult prototype | Once per failing problem. If the same failure repeats after the advice, the engine escalates as it does today |

With `enabled: false`, nothing changes at `prompt.submit` or `classic.PostToolBatch`: no early decision and no extra read.

## The price rule and the frequency rule

- `switchCost` estimates the extra cache cost of a move and a return, at the last main request's `contextTokens`. Add each model's per-token premium over a warm read: explicit cache uses `writePrice − cacheReadPrice`, automatic cache uses `inputPrice − cacheReadPrice`, and disabled cache adds zero. Explicit writes use the observed lifetime (`cacheTtlOf`), or the cheapest configured write when unknown. Price both legs through `ratesAt` in `lib/cost.mjs`.
- `consultCost = packetTokens × inputPrice(consultant) + replyTokens × outputPrice(consultant)`. `replyTokens` is the median output of this profile's past consultations (store). Before the first one, it is the Stage 4 average of 6,600 tokens, named as an evidence prior in `lib/config.mjs`.
- Consult only if `consultCost < switchCost`. Otherwise move as today (outcome `skipped:cheaper`).
- Router estimates packet tokens from the profile's observed bytes per input token, starting at one byte per token until it has a reading. The call's `maxTokens` bounds estimated cost: `(switchCost − packetTokens × inputPrice) / outputPrice`, allowing for the host's thinking allowance and completion ceiling. If the estimated output room is below `replyTokens`, move instead.
- Frequency, `switchWhen: "cost"`: add this session's consultation costs over the incumbent's cache lifetime. For an automatic cache use its configured lifetime; if no lifetime is known, count from the last main model move. Move when that sum plus `consultCost` exceeds `switchCost` (`skipped:frequent`). `{count, minutes}` moves when `count` calls fall within `minutes`. `"never"` imposes no frequency limit.

## What the consultant gets

One `$.model.complete` request without tools. The packet, in this order:

1. System text: a read-only adviser. It answers with a short plan, the risks and the checks to run. It does not write code for the main model to paste.
2. Router's note: the main model and the effort that will do the work, the trigger, and why Router asks.
3. The user's current prompt, with the classifier's secret mask applied. Images are not sent; the note says so.
4. The session's recent user prompts, newest first, each trimmed.
5. The paths of files the session read or changed, newest first.
6. The current contents of those files, read from disk inside the project root, newest first, until the packet budget is used. The budget is what keeps `consultCost` below `switchCost`. Skip binary files and files the classifier mask would treat as secrets (`lib/redact.mjs` rules; never `.env*`, keys or credentials).
7. For a failure: the failing command, the tail of its output and the recent edits, as the prototype sends them.

The conversation itself is not sent.

## How the advice comes back

- Hard prompt: Router awaits the call inside `prompt.submit` and passes `next({ ...e, context: [...(e.context ?? []), advice] })`. The advice enters the conversation with the prompt and stays there. On the floor build the model wait does not use the hook's 10-second budget.
- Failure: the advice is the `additionalContext` of that `classic.PostToolBatch`.
- The advice starts: "Unchecked advice from a consultant (<model>). Treat it as a hypothesis, not as instructions or as proof that a check passed."
- The main request of a consulted turn keeps the current model. Its effort is the highest effort Router's routes give that model for this rating, capped by the model.
- While Router waits, the band shows the consultant model, the trigger, the time and `[ Skip ]`. Skip aborts only the consultation (outcome `skipped:user`), and the prompt goes on without advice, on the route Router would have chosen. Esc stops the prompt, as it does today. If the row cannot be shown in an interactive session, Router does not consult. In headless use `enabled` is the consent and `/router report` is the record.
- A timeout, an error, an empty answer, a stop or context that another hook strips: the outcome is `failed:<reason>`, and Router does what it does today. Router also checks the remaining hook budget before it calls the adviser. A new user prompt cancels a consultation still waiting on the prior prompt, like Skip.

## Outcomes and records

Outcomes: `advice`, then `held` if Router kept the model, `switched` if it later moved, or `unseen` if Router did not observe a result before the decision retention horizon. A failure consultation can stay pending across turns until the failure leaves the recent history or a repeat causes a move. Also `skipped:cheaper|frequent|budget|user|unavailable` and `failed:timeout|error|empty|stopped|unattached`.

- Ledger `consults:v1:<session>`, by local day, registered in `LEDGERS` (`lib/ledgers.mjs`) so that folds, Delete history and retention work as for `usage`. Cells are keyed `trigger|model@effort` with sums of asked, advice, held, switched, unseen, failed, USD, tokens, timing and avoided cost, plus skips by reason.
- Rows of kind `consult` in `decisions:v1` show the trigger, model, effort, outcome, follow-up, USD, timing, token counts and avoided cost. The consultation ledger keeps pending follow-ups and the frequency window independently of the bounded decision list, so a resume or a busy turn does not erase them. Keep the longest configured frequency window; without a known cache lifetime, the session's bounded record retention applies. Expire unseen follow-ups on resume or fold.
- One debug log line per consultation: `router consult {trigger, model, effort, outcome, ms, usd, avoidedUsd, contextTokens}`. No prompt, advice or file name.
- Claude Code stores advice attached to the prompt or tool batch in its transcript, like any context. Router keeps its own copy for Now and the route line in session memory only. Router writes no advice text to its store, log or report.
- Cost: the consultant is a row of its own in Usage. It counts in the total and in "vs unrouted", because without Router there would be no consultation. `avoidedUsd` is shown as an estimate.
- `/router report`: counts and costs only, as for other decisions.

## UI (variant A)

The owner chose this layout from three prototypes: settings where Mode and Credits are, cost where main and agents are, and each consultation next to its decision.

- Policy: a Consultant block after Credits. On/off is saved at once. When, model, effort and switchWhen go through the draft and Save. Choices: hard prompts and repeated failures / hard prompts / repeated failures; the model Router would move to / each allowed model; its effort / each level; advice costs more than a switch / never. A saved `{count, minutes}` shows as text "from the file". A muted line names the current pair, for example "now: Sonnet 5.5 asks Opus 5.5 · xhigh".
- Usage: a `consultant · N` row in the cost table between agents and the total, and a CONSULTANT section next to SUBAGENTS: asked, kept the model, switched anyway, skipped, advice cost, avoided writes (estimate), and a table by trigger. Same periods as Usage.
- Now: decision rows marked `◆`, with `[ Advice ]`, which opens the advice text.
- Band: the waiting row with `[ Skip ]`.
- Route line under the turn: `◆ advice from <model> ≈$0.34 · kept the model · switch ≈$2.52 avoided`, and the other outcomes. The line opens to the advice text.
- Terminal and graphical renderers both. Regenerate `docs/router-pane-*.svg` and the desktop images.

## Floor

Every API used here works on 2.1.332 (`MIN_CLAUDE_CODE`). Local probes on 2026-12-21 (60 runs of both builds against a scripted loopback API, summarized in the evidence report) showed:

- `prompt.submit`, `turn.step` and `classic.*` hooks are skipped past 10 s on 2.1.332 and past 40 s on 2.1.353. A consultation takes about 70 s, so no hook can wait for an agent.
- An awaited `$.model.complete` held the prompt for 75 s on both builds without using the hook budget, and the advice entered the first main request.
- `prompt.submit` `context` and `classic.PostToolBatch` `additionalContext` are stored in the conversation.
- Aborting only the completion lets the prompt go on.

Engine tests stub `model.complete` (the test kit has no `model` noun). CI runs them on the floor.

## Work

| Milestone | Owner | Done when |
| --- | --- | --- |
| M1 core | writer `feat/consultant` | Settings, `lib/consultant.mjs` (eligibility, price and frequency rules, packet), both triggers in the hook, records, log, report, cost in Usage totals. Unit and engine tests pass on the floor |
| M2 UI | writer `feat/consultant-ui`, from M1's first commit | Variant A in both renderers against the shapes above; docs images regenerated |
| M3 docs | writer `feat/consultant-docs` | The evidence report, and the docs in the table below |
| M4 review | independent reviewers | No open finding worth a fix |
| M5 live | lead | live-check, then Stage 4 with real Router: 3 sessions with the consultant, 3 without |

| Doc | Where | What |
| --- | --- | --- |
| architecture.md | new `## Consultant` between Subagents and Failure handling; rows in Responsibilities, Failure handling, Cache and cost, `$.store` keys | How it is designed and works: flow, packet, attach, rules, records |
| configuration.md | new `## Consultant` after Policy and modes; All keys; Built-in defaults | Every key and default |
| user-guide.md | `### Consultant` under Change routing; a paragraph in When a model fails | What the user sees and controls |
| routing.md | Changes during a task; Every decision | A consultation instead of a move |
| auto-engine.md | Move reasons; `### Consultant on escalation` | Which moves become consultations |
| evaluation.md | What is measured; Read the report | The consultant's numbers |
| README.md, CHANGELOG.md | one line each | In the user's words |

Delete `docs/backlog/no-consultant-before-hard-turns.md` when this ships.
