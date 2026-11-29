# Model evidence

Auto routing ranks candidates by `models.<alias>.capability`. Evidence can seed supported efforts where the profile
does not declare a map; unknown stays unknown, and a profile's own declaration always wins.

## Where the data comes from

Two layers:

- **Bundled evidence** (`lib/evidence.mjs`, generated from MIT, Apache-2.0 and CC-BY-4.0 sources: models.dev,
  LiteLLM, LiveBench, Terminal-Bench, LMArena) ships with the package and is refreshed by the evidence check. The
  router seeds the three Codex models listed below, without a declared or preset capability map, from measured
  supported efforts. The local overlay takes precedence over those seeds, and a profile's own declarations always
  win.
- **Local overlay** (`~/.config/claude-router/evidence.local.mjs`) holds data whose terms do not allow
  redistribution. Artificial Analysis is the case: its terms allow personal, noncommercial use with
  attribution, and forbid scraping and redistribution. The overlay is never committed and is never served to
  anyone else.

## Codex model coverage

The bundled Terminal-Bench snapshot measures `gpt-6.2-sol`, `gpt-6.2-astra` and `gpt-6.1-terra` at `max`
only. The resulting low-confidence prior covers default, code, debug and ops; other activities use the default
prior, not a direct activity measurement. Model-level LiveBench scores do not establish effort-level ratings.
There is no bundled rating for `gpt-6-luna` or for the three models at any other effort.

[Refresh the private Artificial Analysis overlay](#refresh-the-overlay) for Luna and for efforts not covered by
the bundled snapshot. The importer accepts OpenAI rows with an explicit effort label for Luna, Sol, Astra and
Terra. Only efforts listed in the profile can use those rows. A benchmark's effort label is not proof that your
gateway supports it. The OpenAI API docs for
[Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol) and
[Astra](https://developers.openai.com/api/docs/models/gpt-6.2-astra) describe the API, not Codex gateway settings.

## Update flow

After a new model, a provider change, or a quarterly refresh:

1. **Prices and catalog** first: update `lib/prices.mjs` or the provider preset as
   [Keep prices current](configuration.md#keep-prices-current) describes.
2. **Artificial Analysis:** `npm run evidence:aa -- --force` refreshes the overlay (the default age guard skips a
   run younger than seven days).
3. **Coverage:** `npm run evidence:report` lists, per configured model, the efforts and activities the overlay
   fills, every unknown or low-confidence cell, and configured ids no overlay entry matches. It reads the overlay
   and the profiles' models lists only, and no file contents or other profile fields are printed. `--json` gives
   machine-readable output.
4. **Probe the gaps:** `npm run evidence:probe -- --plan --model …` lists the cases and the ceiling and spends
   nothing. Run the pairs the report showed missing, then `npm run evidence:aa -- --force` merges the probe
   statistics into the overlay. See [Local probe](#local-probe).
5. **Bundled data (optional):** the snapshots under `data/evidence/<date>/` are committed copies of the public
   sources; refresh a snapshot from its source, then run `npm run evidence:check` to report whether
   `lib/evidence.mjs` still matches them, or `npm run evidence:check -- --write` to regenerate and format it. A
   snapshot that has lost a required column fails the check instead of producing a wrong value.

## Artificial Analysis overlay

### Get a key

1. Create a free account at <https://artificialanalysis.ai/>.
2. Open the Data API docs (<https://artificialanalysis.ai/data-api/docs>) and create an API key.
3. The free tier allows **100 requests per 24 hours** and requires attribution to
   <https://artificialanalysis.ai/>. One full refresh costs one request per page — four today.

### Keep the key outside the repository

The script reads `AA_API_KEY` from the environment first, then from `~/.config/claude-router/aa.env`:

```
mkdir -p ~/.config/claude-router
# write one line: AA_API_KEY=<the key>
chmod 600 ~/.config/claude-router/aa.env
```

Never put the key in the repository, in `router.json`, or in a shell history you share. The script never
prints it; errors name the variable, not the value.

### Refresh the overlay

```
npm run evidence:aa            # refreshes only if the overlay is older than 7 days
npm run evidence:aa -- --force # refreshes now
npm run evidence:aa -- --days=14
npm run evidence:aa -- --help
```

The script fetches the free language-model list, parses the effort from each display name (`GLM-5.3 (Max)`,
`Claude Haiku 5.5 (High)`), records every index and the pricing under `scores`, maps the intelligence and
engineering indices into capability, and atomically rewrites `~/.config/claude-router/evidence.local.mjs` with
mode 600. Run `/reload-plugins` or start a new session to use the refreshed ratings. The script refuses more than
ten pages, so a changed API fails loudly instead of spending the daily limit.

### What the overlay holds

- `capability.<effort>` — `{ default, code, debug, ops, explore, plan, review, docs }`, each a half-step
  0..3. `intelligence` feeds the default/explore/plan/review/docs columns; `engineering` feeds
  code/debug/ops; the strategy-and-operations index is recorded in `scores` for later use.
- `scores.<effort>` — the raw intelligence, engineering and strategy-and-operations indices plus the
  published cost per task, so a value can be audited without another request. Cost per task and the output price
  also scale the auto engine's [output estimate](providers.md#capability-evidence) per effort.
- `confidence` — `medium` when the row names its effort, `low` when the free row has no effort suffix and the
  adapter records it at the strongest effort with a note.
- `aliases` — the exact configured ids the canonical model answers to, including namespaced proxy ids. The router
  also reads an unmatched `-fast` id from its base entry, except for the exact Codex identities above; see
  [Providers](providers.md#where-a-models-capability-comes-from). `evidence:report` matches exact ids only.

Capability is derived from the index through the router's existing policy anchors (Haiku 5.5 high = 1,
Opus 5.5 medium = 2, Opus 5.5 xhigh = 3) using index values from the same private refresh. The adapter
interpolates and rounds to a half-step. If an index lacks three distinct, ascending anchor values, it
contributes no ratings. If neither index can be calibrated, refresh fails without replacing the overlay.
An effort can retain local cost data even when neither usable index rates that effort. A benchmark-derived
prior is not a measured guarantee for this repository's tasks.

### When to refresh

Weekly is enough: AA updates its evaluations at most daily, and free-tier pages change slowly. A weekly run
uses about 16 requests a month, well under the 100-per-24-hours cap. Do not run it in a loop, do not retry a
failed page more than once, and do not run it more than once a day. The default `--days=7` guard makes an
accidental manual run a no-op.

Example weekly schedule (macOS `launchd` or `cron`), keeping the key in the file above:

```
# Monday 09:17 local
17 9 * * 1  cd ~/Workspace/claude-model-router && npm run evidence:aa >> ~/.config/claude-router/aa-refresh.log 2>&1
```

### Troubleshooting

- **401** — the key is missing, revoked, or has whitespace from a copy-paste. Fix the file, never paste the
  key into a chat or an issue.
- **429** — the 24-hour limit is spent. Wait; the next scheduled run will refresh. Do not retry in a loop.
- **A model missing** — the free tier may not evaluate it yet, or its display name did not match. The adapter
  lists only attested ids; add an alias mapping deliberately.

## Local probe

Public benchmarks do not cover every `(model, effort, activity)` cell: GLM at high, DeepSeek at low, Kimi at
low and high, and the review and docs activities have no direct suite. The probe measures the missing cells
on this machine, against the endpoint the router actually uses.

### How a probe task looks

`data/probes/manifest.json` holds tasks with an `activity` (code, debug, explore, plan, review, ops, docs), a
`tier` (micro, low, medium, high — the router's demand scale), a prompt, a deterministic check (`exact`,
`json-equal`, `contains`, `regex`) and an `estimateUsd` ceiling. Tasks marked `example: true` are scaffolds:
the runner refuses them without `--include-examples`. Write real tasks before measuring; keep checks
deterministic where possible, and grade docs/review with a rubric only as a last resort and at low
confidence.

### Run it

```
# 1. See the cases and the estimated ceiling; spends nothing.
npm run evidence:probe -- --plan --model glm=zai-org/GLM-5.3@max

# 2. Run a bounded probe. Repeat --model for more pairs.
npm run evidence:probe -- --run \
  --model glm=zai-org/GLM-5.3@max \
  --model glm=zai-org/GLM-5.3@high \
  --profile ~/.claude-team \
  --repeats 3 --budget-usd 1

# 3. Re-aggregate an existing raw file without spending.
npm run evidence:probe -- --aggregate ~/.config/claude-router/evidence.probe.raw.json
```

The runner spawns the Claude Code CLI once per case with `--model` and `--effort`, one turn, no tools, and a
per-case budget (`--case-budget-usd`, default 0.25, must cover the model's reply or the CLI stops without an
answer). `--concurrency` runs several cases at once; launch errors measure nothing and are excluded from the
aggregate. It stops before the estimated spend exceeds `--budget-usd`, after `--max-cases`, or after three
consecutive launch errors. Raw rows accumulate across runs (`--fresh` starts over) and the aggregate lands in
`~/.config/claude-router/evidence.probe.{raw,}.json` (mode 600). `--wrapper <zsh-function>` runs the CLI
through a provider wrapper such as `claude-work`.

Anthropic pairs probe exactly:
`--wrapper claude-work --no-router --model claude-opus-5-5=claude-opus-5-5@medium` disables the router plugin
through a settings override, so the requested model and effort reach the API unchanged and the work wrapper
supplies its own quota. Without `--no-router` the router rewrites the model to its own route, and the run
measures that route instead. The left side is the canonical id the overlay keys by; the right side is the model
id and effort the CLI is given.

**Limitation:** a provider ID needs a gateway and CLI configuration that accept it with the router off. Some
provider IDs are rejected by Claude Code. A Codex-backed gateway wrapper can pass supported IDs through.
Use `--no-router` and set the model and effort to test that route without router rewrites. A local probe tests
that setup and task set, not general model capability. The runner has no direct HTTP probe adapter.

### How results become capability

For each `(model, effort, activity)` the probe counts passes per tier. Capability is the highest tier whose
pass rate clears 80% with at least three attempts; a next tier that clears 40% adds a half-step. With no
passing tier but enough micro attempts the value is 0; with too few attempts it stays unknown. `default`
aggregates every activity. Confidence grows with attempts: high at 12, medium at 6, low below.

The next `npm run evidence:aa` (use `--force` to bypass the age guard) aggregates the raw probe file and
combines attempts for attested model aliases before calculating ratings. If only a saved aggregate remains or
the raw file cannot be processed, refresh stops and leaves the existing overlay unchanged. The overlay records the statistics
under `probe` and adds `probe` to the entry's `sources`. A probe does not replace an explicitly stored AA
activity value, but it can supply a specific activity rating where AA supplies only an effort default. A set is marked saturated only when
the highest tier was measured and every measured tier passes; it also changes nothing, because it cannot tell a
capable model from a stronger one. A
disagreement larger than one half-step is recorded under `probeDisagreements` for the next task-set
revision. Disagreements compare identical explicit AA activity keys, including `default` against `default`; a named
activity does not use the AA default for comparison. The public bundle is not compared. If there is no matching
AA cell, a probe-derived local rating takes precedence over the bundled rating.

### When to run the probe

On demand, not on a schedule: after adding a model or effort, after a provider changes a snapshot, or
quarterly. Keep the task set fixed between runs so values are comparable; add tasks deliberately and
re-run the affected pairs rather than the whole grid.

## Limits

The overlay is personal routing input. It is not redistributed, not committed, and not used to build a
competing dataset or service. Anything shipped in the package comes from the MIT, Apache-2.0 and CC-BY-4.0
sources listed above.
