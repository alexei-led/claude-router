# Model evidence

The `auto` engine ranks routes by `models.<alias>.capability`. The `shadow` engine uses it to record the Auto choice. The `table` engine ignores it. See [Engines](routing.md#engines).

This page explains where a rating comes from, what happens when one is missing, and how to fill it. A rating is a half-step from 0 to 3 for one model at one effort, for one activity or for `default`. Unknown stays unknown. No source infers a rating from price, model size or an effort name.

## Where a capability comes from

The router reads four sources for each model. The first source that rates a cell wins.

```mermaid
flowchart LR
  A["1 Profile declaration<br/>replaces all others"] --> B["2 Local overlay<br/>AA and probes"]
  B --> C["3 Preset seeds<br/>Anthropic only"]
  C --> D["4 Bundled evidence<br/>three Codex models"]
  classDef core fill:#ecfdf5,stroke:#059669,color:#064e3b
  classDef store fill:#fff7ed,stroke:#ea580c,color:#431407
  classDef stay fill:#f1f5f9,stroke:#64748b,color:#0f172a
  class A core
  class B store
  class C,D stay
```

| Source | What it holds | Rule |
| --- | --- | --- |
| Profile declaration | `capability` under the model in the profile file | Replaces every other source for that model. Cells are not merged. |
| Local overlay | `~/.config/claude-router/evidence.local.mjs` | Fills the efforts the model lists. Beats a preset seed. |
| Preset seeds | `opus` at medium 2, high 3 and xhigh 3, `haiku` at medium 0 and high 1 | Stay where the overlay is silent. |
| Bundled evidence | `lib/evidence.mjs`, for `gpt-6.2-sol`, `gpt-6.2-astra`, `gpt-6.1-terra` | Applies only to a model with no declared or preset capability. |

Details:

- An overlay rating that is a number, or a map with `default`, covers the whole effort. A map without `default` replaces only the activities it names.
- The overlay rates only the efforts in the model's `efforts` list. A model with no efforts reads the `default` entry.
- An overlay entry matches a model ID that equals its key or one of its aliases. The `[1m]` suffix is ignored.
- Legacy policies also match an ID without its leading `hf:` prefix.
- With no match for an ID ending in `-fast`, the entry for the ID without `-fast` applies. A `-fast` ID serves the same weights faster, so the rating carries over. Prices still come from your profile. An entry for the `-fast` ID wins. The Codex models above never use this rule.
- The seeds are policy judgments from the built-in routes. They are not benchmark ratings.
- The bundled data comes from public snapshots (models.dev, LiteLLM, LiveBench, Terminal-Bench, LMArena) under MIT, Apache-2.0 and CC-BY-4.0 licenses. Every bundled rating has low confidence.

### Session coverage

The opt-in [session policy](auto-engine.md#session-routing) also reads matching public priors outside Codex. Run `node scripts/session-coverage.mjs` in the checkout for a read-only inventory. It lists default ratings by model and supported effort, the count available without a private overlay, unresolved efforts and the provisional slots. The OpenAI and gateway matrices are candidate slots, not assertions of endpoint availability. An activity-only prior can inform its activity while the default still reads unknown.

User declarations, including `{}`, win for the entire model. A declaration that only repeats the built-in value wins too, and Router warns once when it sits in an entry copied from the defaults ([Capability](configuration.md#capability)). Next come the local overlay, existing preset seeds, matching bundled evidence and then explicitly provisional policy judgments. **Candidates** marks those judgments as `policy prior`. They are not published measurements. The [source inventory](plans/router-2.0/rating-sources.md) lists sources and gaps.

For Synthetic, an attested `hf:` model ID can use its exact underlying evidence identity. The wire ID does not change. A moving `syn:` role does not inherit a weight's ratings. DeepSeek V4.1 Flash 1214 has its own import identity. Session Auto never applies an October 1017 benchmark to 1214.

The unversioned `deepseek-flash` takes no rating from the overlay or the bundled data, under any autoPolicy. DeepSeek serves each new build under that name ([1214 since 2026-12-14](https://api-docs.deepseek.com/updates)), so a stored rating can belong to an older build. The importer and the probe no longer file it with 1017, and an overlay entry that lists it is ignored. To rate it, declare `capability` in your profile, or put the versioned ID `deepseek-v4.1-flash-1214` in a profile whose endpoint accepts it. The session policies still use their provisional priors from the built-in routes.

### Unrated routes

A route is unrated when its model has no rating at that effort. With the `auto` or `shadow` engine, the pane names these routes:

```text
Auto cannot rank flash@low, flash@high, flash@max: set models.<alias>.capability
```

For Auto, an unrated route loses to a rated one:

- While a rated route is eligible, Auto does not choose an unrated route.
- On an escalation, only rated routes count. These are routes stronger than the current one, or any route that meets the need when the current one is unrated. Auto picks an unrated route only when none of those exists, and never one with a lower effort or on a model with a lower `strength`.
- If no route is rated, Auto picks the cheapest eligible route.
- A move away from an unrated route is judged without its rating.

The warning covers tier routes and, with activity routing on, the activity cells. With `shadow` it also covers the routes that the active mode moves to. Subagent routes and fallbacks are not listed. A name without `@effort` is a model with no efforts.

To fix it, declare the ratings in the profile. Name every effort you want rated, because the declaration replaces the other sources:

```json
{
  "models": {
    "flash": {
      "capability": { "low": 1, "high": 1.5, "max": { "default": 2, "code": 2.5 } }
    }
  }
}
```

The numbers show the shape only. In an activity map, include `default`. A route with no activity, and an activity the map omits, read it. Or fill the cells from evidence with the overlay below.

### Codex model coverage

Terminal-Bench measures `gpt-6.2-sol`, `gpt-6.2-astra` and `gpt-6.1-terra` at `max` only. That gives a low-confidence prior for `default`, `code`, `debug` and `ops`. Other activities use the default prior.

Outside session routing, no bundled rating exists for `gpt-6.3-astra`, `gpt-6-luna`, or the three measured models at another effort. Refresh the [overlay](#refresh-the-overlay) to rate them. The importer takes OpenAI rows that carry an effort label for these models. Evidence applies only to efforts your profile lists. A benchmark's effort label does not prove that your gateway accepts it. The overlay and bundled data match bare and `openai/`-prefixed IDs, with or without `[1m]`.

## Artificial Analysis overlay

[Artificial Analysis](https://artificialanalysis.ai/) (AA) publishes model indices and prices. Its terms allow personal, noncommercial use with attribution. They forbid scraping and redistribution. So the overlay stays on your machine. Never commit it or share it.

### Set up a key

1. Create a free account at <https://artificialanalysis.ai/>.
2. Create an API key in the [Data API docs](https://artificialanalysis.ai/data-api/docs).
3. Save the key as `AA_API_KEY` in the environment, or in `~/.config/claude-router/aa.env`:

```sh
mkdir -p ~/.config/claude-router
# write one line: AA_API_KEY=<the key>
chmod 600 ~/.config/claude-router/aa.env
```

The environment variable wins over the file. The script never prints the key. Errors name the variable, not the value. The free tier allows 100 requests per 24 hours and requires attribution to AA. One refresh uses one request per page, four pages today.

### Refresh the overlay

```sh
npm run evidence:aa            # refreshes only if the overlay is older than 7 days
npm run evidence:aa -- --force # refreshes now
npm run evidence:aa -- --days=14
npm run evidence:aa -- --help
```

The script fetches the free model list. It reads the effort from each display name, such as `GLM-5.4 (Max)`. It keeps rows for models it can identify and skips non-reasoning rows. It writes the overlay atomically with mode 600. Then run `/reload-plugins` or start a new session.

The script stops if AA reports more than 10 pages, so a changed API cannot spend your daily limit. A refresh cannot invent a missing measurement.

The overlay holds, per model and effort:

| Field | Content |
| --- | --- |
| `capability.<effort>` | Ratings for `default`, `code`, `debug`, `ops`, `explore`, `plan`, `review`, `docs` |
| `scores.<effort>` | Raw AA indices, price and cost per task |
| `confidence` | `medium` when the row names its effort. `low` when it does not. |
| `aliases` | The exact IDs the entry answers to |
| `carriedFrom` | Set on a bundled entry that reuses an older model's ratings because no snapshot measures the new model yet (Opus 5.6 and Sonnet 5.6 carry the 5.5 readings). The ratings are not measurements of the new model |
| `probe`, `sources` | Probe statistics, when a probe ran |

How a rating forms:

- The AA intelligence index feeds `default`, `explore`, `plan`, `review` and `docs`. The engineering index feeds `code`, `debug` and `ops`.
- The router maps each index to 0..3 through three anchors from the same refresh: Haiku 5.5 high is 1, Opus 5.5 medium is 2, Opus 5.5 xhigh is 3. It interpolates and rounds to a half-step.
- An index without three distinct, ascending anchor values gives no ratings. If neither index works, the refresh fails and keeps the old overlay.
- A row without an effort suffix is recorded as `max` and as `default`, with low confidence. Its scores go under `max` only.
- Cost per task divided by output price gives an output scale per effort. The [auto engine](auto-engine.md) uses it to estimate output. It applies even when you declare capability. It is not a profile setting.

Refresh weekly. AA updates at most daily. A weekly run uses about 16 requests a month. Do not loop, and do not retry a failed page more than once. A cron entry:

```text
# Monday 09:17 local
17 9 * * 1  cd /path/to/claude-router && npm run evidence:aa >> ~/.config/claude-router/aa-refresh.log 2>&1
```

| Error | Cause and fix |
| --- | --- |
| `401` | The key is missing, revoked or has stray whitespace. Fix the file. Never paste the key into a chat or issue. |
| `429` | The 24-hour limit is spent. Wait for the next run. |
| A model is missing | AA may not rate it yet, or its display name has no match. Only models the script can identify appear. |

### After a new model or a provider change

1. Update prices and the catalog first. See [Models and prices](configuration.md#models-and-prices).
2. Run `npm run evidence:aa -- --force`.
3. Run `npm run evidence:report`. It lists, per configured model, the efforts and activities the overlay fills, every unknown or low-confidence cell, and configured IDs that no entry matches. It reads the overlay and the `models` lists of `~/.claude/*router.json` and `~/.claude-team/*router.json`. It prints no other profile field. `--json` gives machine-readable output.
4. Probe the gaps the report shows. See [Local probe](#local-probe).
5. Maintainers only: `npm run evidence:check` reports whether `lib/evidence.mjs` still matches the committed snapshots in `data/evidence/`. `npm run evidence:check -- --write` regenerates it. A snapshot that lost a required column fails the check.

## Local probe

Public benchmarks leave cells unrated. Review and docs have no direct suite. A probe measures a missing cell on your machine, through the endpoint the router uses. It tests your setup and task set, not general model capability.

`data/probes/manifest.json` holds the tasks. Each task has:

| Field | Meaning |
| --- | --- |
| `activity` | `code`, `debug`, `explore`, `plan`, `review`, `ops` or `docs` |
| `tier` | `micro`, `low`, `medium` or `high` |
| `prompt` | The text sent to the model |
| `check` | A deterministic grader: `exact`, `json-equal`, `contains` or `regex` |
| `estimateUsd` | A cost ceiling for one attempt |

A task with `example: true` is a scaffold. The runner refuses it without `--include-examples`.

### Run a probe

Start with a plan. It spends nothing:

```sh
npm run evidence:probe -- --plan --model glm=zai-org/GLM-5.3@max
```

Then run. This spends money. Repeat `--model` for more pairs:

```sh
npm run evidence:probe -- --run \
  --model glm=zai-org/GLM-5.3@max \
  --model glm=zai-org/GLM-5.3@high \
  --profile ~/.claude-team \
  --repeats 3 --budget-usd 1
```

To aggregate an existing raw file without spending:

```sh
npm run evidence:probe -- --aggregate ~/.config/claude-router/evidence.probe.raw.json
```

Each `--model` is `canonical=providerModelId@effort`. The left side is the ID the overlay keys by. The right side is the model and effort that the CLI gets.

| Option | Effect |
| --- | --- |
| `--budget-usd` | Stops before the estimated spend passes this value. Default 1. |
| `--case-budget-usd` | Cap per case. Default 0.25. It must cover the reply. |
| `--repeats` | Attempts per task. Default 3. |
| `--max-cases`, `--timeout-ms` | Stop after N cases, or set the per-case deadline. |
| `--concurrency` | Cases at once, 1 to 16. Default 1. |
| `--fresh` | Discards earlier raw rows. |
| `--profile` | `CLAUDE_CONFIG_DIR` for the CLI. |
| `--wrapper` | Runs the CLI through a zsh function such as `claude-work`. |
| `--no-router` | Turns the router plugin off, so the model and effort reach the API unchanged. |

The runner starts the Claude Code CLI once per case: one turn, no tools. Launch errors measure nothing and are not counted. The run stops after three launch errors in a row. Raw rows add up across runs. Results go to `~/.config/claude-router/evidence.probe.raw.json` and `evidence.probe.json`, mode 600.

Without `--no-router` the router rewrites the model, and the run measures its route instead. A provider ID needs a gateway and CLI setup that accept it with the router off. Claude Code rejects some provider IDs. The runner has no direct HTTP adapter.

### How results become ratings

For each model, effort and activity, the probe counts passes per tier.

- The rating is the highest tier with a pass rate of 80% or more and at least 3 attempts.
- A higher tier at 40% or more adds a half-step.
- With no passing tier but enough micro attempts, the rating is 0. With too few attempts it stays unknown.
- `default` aggregates every activity. Confidence is high at 12 attempts, medium at 6, low below.

The next `npm run evidence:aa -- --force` merges the raw file into the overlay under `probe`. If the raw file is unreadable, or only an aggregate exists, the refresh stops and keeps the old overlay.

- A probe does not replace an explicit AA activity rating. It can fill an activity where AA gives only an effort default.
- With no matching AA cell, a probe rating beats the bundled rating.
- A set is saturated when its highest tier was measured and every measured tier passes. A saturated set changes nothing, because it cannot tell a capable model from a stronger one.
- A gap of more than one half-step between probe and AA goes under `probeDisagreements`, for the next task-set revision.

Run a probe on demand: after a new model or effort, after a provider changes a snapshot, or each quarter. Keep the task set fixed between runs. Rerun only the pairs that changed.

## Limits

- A rating is a prior for routing. It is not a measured guarantee for your tasks.
- The overlay is personal routing input. Do not redistribute it, commit it, or use it to build a competing dataset or service.
- Everything shipped in the package comes from the MIT, Apache-2.0 and CC-BY-4.0 sources above.
- Experiment records are in [experiments/mod-router/README.md](../experiments/mod-router/README.md).
