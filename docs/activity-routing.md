# Activity routing

The router uses **tier** for difficulty, **goal** for the task's final deliverable, and **phase** for the current step.
The route uses the goal's activity and the current work preference: bounded commands can use `ops`, while adaptive
operations use the profile's same-tier reasoning or code preference. The durable goal does not change.
Activity routing is `on` by default. This page shows the default choices, why each one is there, and how to
change them.

The numbers below come from Anthropic's system cards and from a replay of one developer's sessions at list prices.
They do not measure this router's answer quality or your bill.

## What it does

With activity routing on, Jev, the Clef variants, OpenAI and the Valar classifiers answer tier, continuation, goal and phase questions together. The existing
`activity` field and route matrix name the goal; the phase can select the `ops` cell for bounded command-only work.
Ollama asks for the tier first and can ask for the goal in a second call if enough time remains. It does not provide a phase, so it cannot introduce a bounded-ops discount. A route is a model and an effort.

| Goal      | The task produces                                               |
| --------- | --------------------------------------------------------------- |
| `code`    | Changed code or config, including tests and their verification  |
| `debug`   | A found cause: failing tests, stack traces, "why does X..."     |
| `explore` | An answer: explain code, find where something happens, research |
| `plan`    | A decision or plan: design, task breakdown, trade-offs          |
| `review`  | Findings about existing code: a PR, a diff, an audit            |
| `ops`     | Specified operations as the task's final deliverable            |
| `docs`    | Prose for people: README, docs, comments, commit messages       |

The phases are `produce`, `reason`, `verify`, `execute`, `report` and `uncertain`. A request to implement
an endpoint and run tests has goal `code`; “run the tests” can have phase `verify` while the goal stays `code`.
Tests **and fixes** are not verification-only. A terminal command by itself does not make the task an `ops` goal.

When both the goal and a `verify` or `execute` phase meet `policy.activityMass`, the router considers the
`ops` cell. It uses the lower of their supports for the existing activity-switch gates; it does not multiply them
or claim they are independently calibrated. For goal `ops`, accepted `reason` uses the same-tier `debug` cell and
accepted `produce` uses `code`, including the active routing mode and explicit user cells. It never substitutes a
possibly weaker generic route for adaptive work: a mixed cost profile can keep DeepSeek at medium while its generic
medium is GLM Flash. These are work preferences, not new activities or universal model-quality scores. Explicit debug/code cells,
including an explicit use-tier cell, remain authoritative. If a missing cell merely inherits a generic route that
is declared weaker than ops, the stronger ops preference is retained; unknown suitability is not inferred from price.
An explicit debug/code floor may be nominated on a continuation even when model order is unknown, but confidence,
cache, escalation-hold, cash and eligibility gates still decide. An inherited unknown generic cell gets no exception.

When the bounded ops pair and its accepted reasoning/code preference are identical, the semantic preference still
applies before tier policy: a later high-tier upgrade must use the work floor, not bounded ops. A protected physical
ops cell keeps accepted work intent separately for later tool-context or modality refits. A nomination is not
acceptance: confidence, hold, cash and eligibility refusals keep the incumbent's accepted intent (or none), including
when its activity label matches the proposal. Refits use that accepted outcome, never a rejected role. If a
smaller-window proposal is rejected because context/history is unmeasured, restored and fallback cells each resolve
their own accepted floor; native/base alternatives retain their existing eligibility.
A physical change derived from the current phase uses the lower of goal and phase support, even if the label is
unchanged. Genuine mode/configuration changes to an already accepted preference retain their usual support rules. That transient intent
clears with a history reset, superseding advice or observed upward move, pin/off mode, or native-unavailable fallback;
it never creates a new goal or bypasses eligibility gates.

For goal `ops`, `report` or a missing, malformed, uncertain or weak phase introduces no new ops discount: a continuation
keeps its eligible incumbent, and a fresh task considers the existing generic tier route through the usual gates.
Other goals keep their normal activity preference when phase is unclear.
The usual cache, dwell, escalation, model availability, context and credits checks still apply. A background phase answer expires when newer messages have arrived since its snapshot; stale bounded-command evidence cannot justify a cheaper step. A successful
classifier decision displays goal, phase and the route activity separately. Pins ignore activity routing.

The router keeps a bounded goal in memory for this session. It sends it as untrusted classifier context; a positively
identified continuation keeps it, a new task replaces it, and an ambiguous continuation drops it. A progress
notification uses the active goal but does not replace it or authorize a downgrade, because its originating task is not reliably known. The goal clears on session end, compaction or a detected
history rewind. A late notification may concern an older task; it is not proof of the current goal.
Goal memory is created only on positive new-task evidence; an unanchored continuation does not become a new goal. Ollama has no continuity answer and does not retain the anchor. No goal text is written to the activity or decision records. Classifier providers receive the goal and recent text.

Most cells use the tier's own route, the **base route**. A few cells have an **override**. When the activity is
unclear, or the classifier gives it less than 60% probability, the router moves back to the base route if the move
passes the cache check below. When the classifier gives no activity answer at all, the running activity stays. A pinned
turn uses the pinned tier's base route.

The router compares routes, not labels. If the new activity resolves to the route already running, nothing changes.
A move to a cheaper route must pay back its cache write first. A move to a stronger route needs the classifier's
support. The [user guide](user-guide.md#route-by-activity) has the full rules.

The goal and phase come from the prompt, so they can be wrong. A prompt such as "run the worker brief" reads as `ops` and the
turn may then spend 80 requests writing code. The router therefore also watches the turn's own tool calls. Once the
turn edits a file, it moves to the `code` route of its tier (or `docs` for doc files) if that route is stronger. This
move only goes up. The cache cost does not hold it back; only the cash cap on a credits-billed model can. A later
classifier review in the same turn can move it down again, past the checks in
[Changes during a task](user-guide.md#changes-during-a-task). The next turn starts from the route the turn ended on.

## The default matrix

A `·` cell uses the base route.

| Activity                          | `micro`        | `low`             | `medium`         | `high`       |
| --------------------------------- | -------------- | ----------------- | ---------------- | ------------ |
| Base route                        | Haiku · medium | Haiku · high      | Opus · medium    | Opus · xhigh |
| `code`, `debug`, `plan`, `review` | ·              | **Sonnet · high** | ·                | ·            |
| `ops`                             | ·              | ·                 | **Haiku · high** | ·            |
| `explore`, `docs`                 | ·              | ·                 | ·                | ·            |

Why each row:

- **Base route.** The tier ladder, unchanged since 1.4. It runs for every cell without an override, and for every
  turn when activity routing is `off`.
- **`code`, `debug`, `plan`, `review` at `low`: Sonnet · high.** Code is where Haiku trails most. Sonnet at `high`
  scores well above Haiku on coding tests. Sonnet at `medium` does not, so it is not used.
- **`ops` at `medium`: Haiku · high.** Command runs last many requests, so Haiku pays back its cache write. Haiku is
  weaker on multi-step tool work, so `ops` at `high` stays on Opus. Repeated tool errors move an `ops` turn to the
  `high` route, Opus · xhigh. An `ops` turn that starts editing code moves to Opus · medium.
- **`explore` and `docs`.** Moving them saved nothing in the replay. Haiku also scores lower on research
  benchmarks: 50.1% on Humanity's Last Exam with tools against 63.0% for Opus at `medium`. They keep the base routes.

The matrix uses five routes on three models. Opus 5.5, Sonnet 5.5 and Haiku 5.5 keep one cache across efforts, so the
five routes use three caches, one more (Sonnet) than the base routes alone. On a provider that caches each effort apart,
each (model, effort) pair is its own cache. [What we do not know yet](#what-we-do-not-know-yet) has what transcripts
show about that shared cache, and its limits.

## Which model fits which work

**Haiku 5.5**: running commands, lookups, quick answers, commit messages, routine edits.

- It is weakest at code. Terminal-Bench 4.0: Haiku 39.2%, Sonnet 70.6%, Opus 66.4%. SWE-bench Pro: 64.8%, 81.3%,
  89.9%.
- Its quality depends on effort more than the larger models do. Automatic `quality` selection prefers `high`,
  with one exception: bounded `ops` at `medium` may use `xhigh`. Explicit higher settings and pins remain supported.
- Anthropic documents an `xhigh` risk in multi-turn chats: Haiku sometimes puts the whole answer in its thinking
  and shows no reply. This was not reproduced by the High-only pilot; the preference is not a provider-wide effort cap.
- Above 100,000 tokens of context, Anthropic charges 5 times Haiku's list price. Even then it costs at most a quarter
  of what Opus costs per token, and against Sonnet a quarter for input and output and half for cache reads.

**Sonnet 5.5**: small, well-defined code changes.

- At `high` it scored about 49% on FrontierCode Main and 47.8% on CursorBench 4.0. Haiku at `high` scored about 42%
  on FrontierCode Main.
- At `medium` it scored about 37% and 39.2%, below Haiku at `high` on FrontierCode Main. That is why the defaults use
  `high`.
- Every Sonnet rate is half of Opus's: it reads cached context at $0.10 per million tokens against $0.20. In long
  sessions a request costs about half of one on Opus.

**Opus 5.5**: ordinary and hard engineering, design, review, and research answers.

- At `medium` it has the best FrontierCode Main score on Anthropic's chart, 54.6%. On CursorBench 4.0 it scored
  52.5%, close to Sonnet at `xhigh` (53.1%).
- At `high` and `xhigh` it scored the same on CursorBench 4.0 (56.0%). `xhigh` gains a little on research and long
  knowledge work.

These are Anthropic's results, mostly at `max` effort and in other harnesses. They are not a claim of equal quality.

## What a model change costs

Each model keeps its own cache of the conversation. A model change writes the whole conversation into the new model's
cache. In the sample below Claude Code always wrote a one-hour cache, which costs twice the input price.

At 350,000 tokens of context, the typical size in that sample, at list prices, for a request that reads the whole
context from the cache and writes about 3,000 output tokens:

| Cost                         | Haiku 5.5   | Sonnet 5.5  | Opus 5.5    |
| ---------------------------- | ----------- | ----------- | ----------- |
| Write the whole context once | $0.35       | $1.40       | $2.80       |
| One request on a warm cache  | about $0.03 | about $0.07 | about $0.13 |

- A move from Opus to Haiku pays back after about 4 requests, from Sonnet after about 9. Command runs lasted 6 to 11
  requests at the median, so the `ops` move at `medium`, from Opus, pays back. Question-and-answer runs lasted 1 to 3,
  so moving `explore` does not.
- A move from Opus to Sonnet saves about $0.07 per request and costs $1.40 to start: about 22 requests to pay back.
  It rarely does. That is why the defaults do not move `medium` or `high` work to Sonnet.

The router does this sum for every move with the prices in `router.json`. A move to a cheaper route inside a tier is
taken only when it pays back within the payback horizon. A move down a tier weighs the same cost against the
classifier's confidence: a costly write needs a more confident answer, but a confident enough answer can still move. Like the table, it prices Haiku at five times its list rates above 100,000 tokens
(`models.haiku.longContext` in [Configuration](configuration.md)).

## Turn it off

| Mode  | What the router does                                                                       |
| ----- | ------------------------------------------------------------------------------------------ |
| `on`  | The default. Asks the activity and runs the override when the cell has one.                |
| `off` | Skips the activity and phase questions and does not use activity overrides.                |

A `router.json` that still sets `"shadow"`, a mode removed in 1.10.1, is read as not setting it: the default, `on`, runs, and the next save from the pane drops the value.

Pick one of:

- Run `/router activities off`. It is saved as a project override at once. **Undo** in the
  pane reverts it.
- Open the pane with `/router`, press `2` for the **Routes** tab, set **Activity routing** at the top, and press
  **Save** (`s`).
- Write it in `router.json`:

  ```json
  { "activityRouting": "off" }
  ```

Routing as a whole has its own on/off pair at the top of the pane. Turning routing off keeps Claude's model for every
turn, whatever the activity mode.

## Change a cell

**In the pane.** Open `/router` and press `2` for the **Routes** tab. It starts with the mode, then one grid: a column
per tier, the **every turn** row with each tier's own model, and a row per activity. A cell shows the model the activity
runs at that tier, such as `sonnet·high`, or `·` for the tier's model; `°` marks a built-in default. Select a cell to
edit its model and effort under the grid. **Use tier model** drops the override; **Restore default** puts a built-in
one back. Edits are a draft: the tab reads **Routes ●** and lists the project overrides they change. **Save** (`s`)
stores them for this profile and project, **Discard** (`d`) drops them, and **Undo** (`u`) reverts the last write. A yellow note flags a cell
stronger than the tier above, or the only cell on its cache, which adds one. A selected cell whose override
changes nothing says `same as the tier’s model: no effect`.

**In `router.json`.** `activities.<activity>.<tier>` takes `model`, `effort`, or both. A field you leave out keeps its
default. This runs `code` at `low` on Sonnet at `xhigh` and adds `max` effort for hard code:

```json
{
  "activities": {
    "code": { "low": { "effort": "xhigh" }, "high": { "effort": "max" } }
  }
}
```

A cell in the profile cannot be `null`. Giving it the tier's base route explicitly freezes that model and effort:


```json
{
  "activities": { "ops": { "medium": { "model": "opus", "effort": "medium" } } }
}
```

Two other directions, with what they trade:

- **Cheaper.** Put `ops`, `docs`, and `explore` at `medium` and `high` on Haiku · high. Haiku scored 39.2% on
  Terminal-Bench 4.0 against 66.4% for Opus, and 50.1% on Humanity's Last Exam with tools against 63.0% for Opus at
  `medium`.
- **Stronger.** Put `code`, `debug`, `plan`, and `review` at `low` on Opus · medium, and `ops` at `medium` back on
  Opus · medium.

```json
{
  "activities": {
    "code": { "low": { "model": "opus", "effort": "medium" } },
    "debug": { "low": { "model": "opus", "effort": "medium" } },
    "plan": { "low": { "model": "opus", "effort": "medium" } },
    "review": { "low": { "model": "opus", "effort": "medium" } },
    "ops": { "medium": { "model": "opus", "effort": "medium" } }
  }
}
```

**Activity threshold.** An activity applies only when the classifier gives it at least this probability. Below it, a
new task goes back to the base route if that move passes the usual checks; the running task follows
[Changes during a task](user-guide.md#changes-during-a-task). The default is 60% (`policy.activityMass: 0.6`); the same threshold applies independently to the phase. Change it on the Policy tab under **Activities**,
or in `router.json`. There is no data to tune it on yet: the probe results record whether the
label was right, not the classifier's probabilities.

[Configuration](configuration.md#activity-routing) has the full schema.

## Upgrading from 1.6

1.6 asked the activity but ran the base routes. 1.7 turns activity routing `on`, with the matrix above.

- A `router.json` with `activityRouting: "off"` keeps it. Any other file now runs `on`. To keep 1.6's routes, run
  `/router activities off`.
- A session started on Sonnet 5.5 used to start with routing off, because no tier route used Sonnet. Sonnet now runs
  the `code` cell at `low`, so the session starts with routing on and the router may move it to Haiku or Opus. To
  stay on Sonnet in this session, choose it with `/model` or run `/router off`. To make future Sonnet sessions start
  with routing off, also run `/router activities off`.
- Overrides you saved stay as written. An override that sets only one field, such as `"effort"`, takes the other from
  1.7's built-in for that cell, or from the base route where 1.7 has none (`explore` and `docs` at `medium`, `docs` at
  `low`). 1.6's overrides in those cells and in `ops` at `medium` were Sonnet · medium, so such a cell can now run
  another model or effort. Write both `model` and `effort` to keep 1.6's route.
- If you removed a 1.6 built-in override that 1.7 no longer has, such as `docs` at `low`, its cell on the Routes tab
  says "same as the tier’s model: no effect". Press **Use tier model** and **Save** to follow the tier even if its route changes. The pane stores a project-only `null` activity cell; clear the stored overrides to inherit the profile again.
- 1.6 reads the same keys. A file without `activityRouting` runs 1.6's default under 1.6.

## What the estimates mean

**In the pane.** The band and the Now tab report Claude's own readings: cost, context, and cache. The
dollar figures next to them, such as the switch cost, and the payback, are estimates
at the list prices in `router.json`. They are not your bill: a plan does not charge list prices. They are not measured
savings: the router does not know what another model would have answered, or how many requests it would have needed.

**The replay behind the defaults.** We replayed 10 days of one developer's Claude Code sessions at list prices, main
conversation only. Each request kept its recorded size and output. The tier came from the route that ran. The activity
came from the tools the turn used. In the 11 sessions with router markers, the default matrix came out between 2% below
and 1% above what ran, with 19 or 20 model changes where the sessions had 14. 1.6's matrix came out between 4% below
and 15% above. The ranges cover seven ways to run the replay.

Limits:

- One developer, 10 days, 11 router sessions. In a sample this small, a few percent is one or two cache writes.
- List prices, not a subscription bill.
- The replay keeps each request's output and the number of requests. A weaker model can need more requests, a
  stronger one fewer. It does not measure answer quality.
- The tools a turn used show `code`, `ops`, `docs`, and reads. They cannot show `debug`, `plan`, or `review`.

## What we do not know yet

- The answer quality of routed sessions.
- How well the classifier labels real turns. On 70 synthetic prompts, Jev (`jev-1.13.0`, not the current default) and OpenAI labelled all 70 right; see
  [Evaluation](evaluation.md#activity-probe-set). The **Label fits tools** bar on the Classifier tab, with this
  session's figure beside it, checks your own turns against the tools they used.
- Whether an effort change on the same model always keeps the cache. Claude Code's prompt-caching docs say it does on
  Fable 5.1 and later and the 5.5 models with an API key or a subscription, and the router prices it so. On 2026-11-11 we counted
  104 such changes with under 270 seconds between requests in 30 days of Claude Code transcripts, main thread only, up
  or down, inside a turn or at a turn start. The request after the change still read the cache in 102 of 104. The
  median share of the prompt written to the cache after a change was 0.4 to 0.5% on Opus and Haiku and 0.1 to 0.7% on
  Sonnet; the same models without a change wrote 0.2 to 0.4%. Limits: these are transcripts, not a controlled test.
  Opus had 29 changes up and 33 down and Haiku 18 up and 15 down, but Sonnet had 7 up and 1 down, and Fable 1 up,
  which is too small to count. Two changes lost the cache, and we did not look into why.
- Whether Claude Code sends an effort that the router changes inside a turn. The router changes it in the same
  `turn.step` hook that changes the model. On Claude Code 2.1.322, in transcripts of 2026-11-10 and 2026-11-11, the
  router did so in 6 cases: all 6 requests still carried the turn's first effort, while the changed model was sent in
  every case. At the start of a turn the router's effort was sent in 145 of 145 decisions. Transcripts from older
  versions, 2.1.296 to 2.1.319, show the effort changing between tool results inside a turn. We have not reproduced this
  in isolation. So the band and the decision record can name an effort that did not run; the request parameters in the
  transcript show what ran.
- How many requests a turn needs on each model.

## Sources

- Claude Haiku 5.5 system card: Table 8.1.A; FrontierCode Main by effort (Figure 8.3.A); Terminal-Bench 4.0 (§8.4);
  Humanity's Last Exam with tools by effort (Figure 8.8.1.A); OSWorld 2.1 (Figure 8.9.3.B); effort and PhysicianBench
  (§8.11.3).
- Claude Sonnet 5.5 system card: Table 8.1.A; FrontierCode by effort (Figure 8.4.A); CursorBench 4.0 by effort
  (Figure 8.8.A).
- Claude Opus 5.5 system card: Table 8.1.A; FrontierCode (§8.4); CursorBench 4.0 (§8.8); AA-Briefcase (§8.14.4).
- Anthropic prompting guides for Haiku 5.5 and Sonnet 5.5: effort starting points, Haiku at `xhigh` in multi-turn
  chat.
- List prices: [`lib/prices.mjs`](../lib/prices.mjs).
