# Configuration

Select a [provider profile](providers.md), then configure the key of the classifier you use. This page describes the selected router file and the project settings that can override it.

## Key and profile settings

| Item                                        | Where it lives                                             | How to change it                                                                                                                                                                    |
| ------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Jev API key                                 | Sensitive plugin option `typesafe_api_key`                 | Run `/plugin configure router`, or use **Set up** or **Credentials → Edit** in the router pane (on the desktop app, VS Code and mobile they show the command to run in a terminal). |
| Cloudflare API token                        | Sensitive plugin option `cloudflare_api_token`             | The same dialog. Used by Clef, Clef Flash and Clef Omni.                                                                                                                            |
| Cloudflare account ID                       | Plugin option `cloudflare_account_id`                      | The same dialog, or the config menu row. Not a secret.                                                                                                                              |
| OpenAI API key                              | Sensitive plugin option `openai_api_key`                   | The same dialog. Used by the OpenAI classifier.                                                                                                                                     |
| Valar API key                               | Sensitive plugin option `valar_api_key`                    | The same dialog. One key with Decisions access serves both Valar classifiers.                                                                                                        |
| Router settings and classifier              | The selected router file in the active Claude Code profile | Edit the profile file directly; pane changes are separate project overrides.                                                                                                        |
| Execution provider credentials and API cost | Claude Code                                                | The Mod leaves these to Claude Code.                                                                                                                                                |

The active profile directory is `CLAUDE_CONFIG_DIR` when set. Otherwise it is `~/.claude`. The Mod does not need an Anthropic proxy URL, model alias, hint header, daemon, or custom status line.

The Mod reads each value from its plugin option first. When the option is empty, it reads the environment variable of the same name in upper case, then the one Claude Code exports for the option:

| Plugin option           | Environment variables                                                 |
| ----------------------- | --------------------------------------------------------------------- |
| `typesafe_api_key`      | `TYPESAFE_API_KEY`, `CLAUDE_PLUGIN_OPTION_TYPESAFE_API_KEY`           |
| `cloudflare_api_token`  | `CLOUDFLARE_API_TOKEN`, `CLAUDE_PLUGIN_OPTION_CLOUDFLARE_API_TOKEN`   |
| `cloudflare_account_id` | `CLOUDFLARE_ACCOUNT_ID`, `CLAUDE_PLUGIN_OPTION_CLOUDFLARE_ACCOUNT_ID` |
| `openai_api_key`        | `OPENAI_API_KEY`, `CLAUDE_PLUGIN_OPTION_OPENAI_API_KEY`               |
| `valar_api_key`         | `VALAR_API_KEY`, `CLAUDE_PLUGIN_OPTION_VALAR_API_KEY`                 |

Export the variables before you start `claude`. Without the key or the account ID of the active classifier, the Mod keeps Claude's current model and reports which value is missing.

Project and local settings cannot set `HOME`, `CLAUDE_CONFIG_DIR`, or `CLAUDE_ROUTER_PROVIDER` for this Mod. Those overrides make the router unavailable for the session, so a project cannot redirect the router to another profile's key or configuration.

## Provider profiles

Set `CLAUDE_ROUTER_PROVIDER` to select `<provider>-router.json` in the active Claude Code profile.
Unset, empty, or `anthropic` selects `router.json`.
See [Providers](providers.md) for selection examples, built-in defaults and complete custom profiles.

The same schema applies to every router file. This reference uses `router.json` as shorthand for the selected file.
A non-Anthropic file must exist and validate. It never falls back to `router.json` or inherits settings from it.

## Project routing settings

Router resolves routing settings from lowest to highest priority:

1. **Provider defaults**, then the active profile's **`router.json`** (Anthropic) or **`<provider>-router.json`**.
2. **Shared mode** in the launch directory's **`.claude/router.json`**. This file accepts only `mode`.
3. **Hand-edited project settings** in **`.claude/router.local.json`** (Anthropic) or
   **`.claude/<provider>-router.local.json`**. Add the file to `.gitignore` if it should stay private. The file applies
   to every active profile of that provider in this workspace; choose model and classifier deadline keys that exist
   in each profile that uses it.
4. **Stored project overrides** saved from the pane or `/router engine` and `/router activities`. These belong to
   the canonical Claude Code launch directory **and** the canonical active profile directory and provider. They are
   not shared with other profiles, checkouts or launch subdirectories, and are not committed with the project.
5. **Session mode**, set by `/router mode <mode>` until cleared with `/router mode default`. It overrides only `mode`.

The launch directory is not necessarily the Git root. An alias of the same launch directory uses the same scope when
Claude Code resolves it to the same canonical path. There is no project scope when launched in the active profile or
home directory (including aliases), when the project's `.claude` resolves to the profile, or when the scope cannot
be verified. Router checks that the `.claude` directory and the project JSON files under it are regular and not links.
These checks are best effort: the host checks and reads by path separately, so it cannot guarantee that a path
was not replaced between those calls. The Mod never writes any of these JSON files. Edit them by hand and run
`/reload-plugins` to apply changes. An unreadable or invalid optional source is ignored with a warning; the other levels still apply.

The local file accepts `mode`, `routingEngine`, `activityRouting`, `baselineTier`, `routes`, `activities`, `policy`,
`modes.<mode>.policy`, and `classifiers.<known-id>.timeoutMs`. It cannot add models or classifiers, change a provider,
choose the active classifier, or change endpoints, protocols or credential bindings. The pane can select an existing
classifier from the trusted profile catalogue; its Classifier tab shows where it sends prompts. No key is stored in the
project overrides.

```json
{
  "mode": "balanced",
  "routes": { "high": { "effort": "max" } },
  "activities": { "code": { "low": null } },
  "policy": { "activityMass": 0.7 }
}
```

A missing field inherits from the next lower layer. Explicit values, even when equal to built-in defaults, override
lower layers. A project activity cell of `null` explicitly uses the tier's route, without freezing its current model
or effort. `effort: null` instead leaves the effort to the session. See [Save and undo changes](user-guide.md#save-and-undo-changes)
for clearing stored overrides and recovering from a store failure.

In the local file, `timeoutMs` may be at most 5000, the largest deadline the pane offers: a cloned repository cannot
make each turn wait longer. A higher value makes Router ignore the whole file and warn with the setting's name. The
limit does not apply to your own `router.json`.

When the local file applies, an interactive session shows one toast per session start, for example
`Project .claude/router.local.json changes routes, classifiers: /router to review`. It names the top-level settings the
file sets, never their values. The shared `.claude/router.json` raises no toast: it can only choose a mode among your
own routes and policies.

## Model capability declarations

`models.<alias>.capability` is an optional map of supported efforts to adequacy levels: 0 (micro),
1 (low), 2 (medium), or 3 (high), with half-steps allowed. For example:

```json
{
  "models": {
    "sonnet": {
      "capability": { "medium": 1.5, "high": { "default": 2, "code": 2.5 } }
    }
  }
}
```

Each effort maps to a number or to an activity map `{ default, code, debug, explore, plan, review, ops, docs }`; an
activity the map omits uses `default`. These example values illustrate the shape, not measured model performance.
Anthropic has user-derived built-in policy seeds; see [Providers](providers.md#capability-evidence). Users may
replace or clear them. Missing maps and entries are unknown, not 0. For a model with `efforts: []`, use only
`"default"` for its no-effort candidate. Other keys, unsupported efforts, non-numbers and leaf values outside 0–3
or between half-steps are invalid.

A user-supplied map replaces the preset map in full; `{}` clears it. Replacing a model ID clears inherited
capability, even if the same alias is kept; the `[1m]` context hint alone does not change identity. Changing
`efforts` prunes unsupported inherited entries; unsupported explicitly supplied entries are rejected. Capability
is separate from `strength`, which still controls the current table routing. The pane warns under `auto` and `shadow`
about [routed cells with no capability](providers.md#unrated-routes). Capability declarations affect `auto` and `shadow`; the default `table` uses strength. Built-in declarations and their evidence limits are listed in [Providers](providers.md#capability-evidence). To fill unknown entries from public benchmark data, including a private Artificial Analysis overlay, see [Model evidence](evidence.md).

### Provider prices

All non-Anthropic built-in model windows are at least 1M tokens.
Every built-in price, Claude and provider, comes from [`lib/prices.mjs`](../lib/prices.mjs), which names each vendor's official price page and the date the prices were last checked: 2026-11-04 for the provider prices and 2026-11-10 for Anthropic. See [Keep prices current](#keep-prices-current).

| Model              | Input / output / cached input, USD per million tokens |
| ------------------ | ----------------------------------------------------- |
| DeepSeek Flash     | 0.30 / 1.20 / 0.006                                   |
| GLM-5.3-Flash      | 0.15 / 0.50 / 0.03                                    |
| GLM-5.3            | 1.40 / 4.40 / 0.26                                    |
| MiniMax-M3.1-Flash | 0.15 / 0.60 / 0.015                                   |
| MiMo-V2.6-Flash    | 0.14 / 0.28 / 0.0028                                  |
| MiMo-V2.6-Pro      | 0.435 / 0.87 / 0.0036                                 |
| Kimi-K3.1-Pro      | 2.00 / 10.00 / 0.20                                   |

These are estimate inputs, not an invoice; z.ai plan quota uses its own multipliers. DeepSeek Flash lists its peak rates: 01:00–04:00 and 06:00–10:00 UTC, Monday to Friday. At every other hour it bills half, and the router prices each reply and each routing estimate at the rate of its time. DeepSeek also bills Chinese public holidays at off-peak rates, which the router does not know, so a holiday is priced at peak, the higher bound.

### Keep prices current

A weekly GitHub Actions job (`.github/workflows/prices.yml`) runs `npm run prices:check`. It reads the Anthropic, DeepSeek, Kimi, MiniMax and z.ai price pages, compares them with `lib/prices.mjs`, and opens a pull request when a price, a long-context tier or DeepSeek's peak hours change. A page it cannot read opens a "Price check failed" issue. The MiMo page needs a browser, so the job lists it for a person to check. The pull request needs the repository setting **Allow GitHub Actions to create and approve pull requests**, and CI starts on it once a maintainer closes and reopens it. Run the check yourself with `npm run prices:check`; add `-- --write` to rewrite `lib/prices.mjs`. Prices in `router.json` always override the built-in ones.
All non-Anthropic built-in presets use `billing: "credits"`.
For an included-plan model, set `billing: "plan"` to disable the cold-input cash cap.
`billing` does not change a price: the pane prices plan and credits models at configured API rates (list/custom), labels every total `API estimate` with `≈`, and identifies the mixed credits subtotal as an estimate, not an invoice; see [how dollars are paid](user-guide.md#how-dollars-are-paid).
A provider name or URL does not establish its billing product.

### Provider cache behavior

`cache.mode` controls the router's cost estimates, not the provider's server cache.

| Mode        | Use                                                    | Estimate                                                 |
| ----------- | ------------------------------------------------------ | -------------------------------------------------------- |
| `explicit`  | Anthropic default                                      | Configured write multipliers and TTLs                    |
| `automatic` | All other built-in profiles and custom-profile default | Reported hit/miss input rates, no separate write premium |
| `disabled`  | No cache discount to model                             | All input at the uncached rate, never marked warm        |

Automatic-cache bounds allow a future hit or a full miss, including after an observed miss.
The router does not assume a five-minute or one-hour lifetime. Payback is unknown.
Same-model effort changes retain votes, dwell and the cold-input cap.
They skip fixed-token payback because it cannot value changes in generated thinking tokens.

`cache.effortScope` accepts these values:

| Value      | Meaning                                                                        |
| ---------- | ------------------------------------------------------------------------------ |
| `auto`     | Existing Claude cache detection                                                |
| `shared`   | One cache identity across efforts                                              |
| `separate` | One cache identity per effort                                                  |
| `unknown`  | Keep observations separate without claiming that the provider separates caches |

Automatic-cache presets use `unknown`. Set `shared` only when the provider contract establishes sharing.
An unknown cache state is not proof of a miss.

[DeepSeek caching](https://api-docs.deepseek.com/guides/kv_cache) is automatic and best-effort. Its Anthropic endpoint ignores explicit cache controls.
[z.ai caching](https://docs.z.ai/guides/capabilities/cache.md) has no verified model-specific TTL.
MiniMax and MiMo expose automatic prefix caching; no retention guarantee is assumed here.
Kimi's default five-minute cache fills cost the ordinary input rate; the preset does not select top-level one-hour
cache control, whose writes cost twice as much. Its observed default fills/reads are priced, but TTL is not used
to promise future hits. A custom client that selects one-hour Kimi caching must configure its write premium.
MiMo's currently free cache-write promotion is not treated as free cold input.
Claude Code's `DISABLE_PROMPT_CACHING` does not establish whether an automatic server cache is disabled.

Known observed usage is retained in Usage even when savings cannot be compared.
For automatic caches, routing-versus-your-model comparisons require an identical observed route.
Otherwise the band and pane show observed spend, replies, tokens and activity costs, and no saving.
The band's second row says `not compared`, or how many replies are not, such as `3 of 20 not compared`.
A period with any uncompared reply shows no saving. In the Usage breakdown, a row without full comparison coverage shows
`—` under `vs unrouted`, and its opened row says `comparison unavailable`.
The router never substitutes zero savings or invents another route's cache hit rate.
Models with `efforts: []`, including MiMo, ignore session effort in the comparison identity.
Missing counters remain unknown. See [provider acceptance checks](evaluation.md#provider-profiles).

## Routing engine

Set `routingEngine` in the selected profile file (`router.json` or `<provider>-router.json`); the default is `table`.
For example, set `{"routingEngine":"shadow"}` or `{"routingEngine":"auto"}`; omit the key to use `table`.
Set it in this file, or with `/router engine table|shadow|auto`, which saves a project override with Undo.

- **`table` (default):** the deterministic tier-by-activity routes are used. Routing modes transform those routes before the table policy.
- **`shadow`:** the table still sends every request. The automatic engine records one-step proposals against the real incumbent and cache, without keeping a separate route history or asking the classifier again. The Now pane notes a proposal that differs from the route that ran, with its next-turn estimate. `/router decisions` shows demand, target, capability (or unknown), outcome, a next-turn estimate and, when recorded, the route auto would serve past its move gates with the reason ([shadow rows](auto-engine.md#shadow-rows)). While shadow is enabled, the main-turn hook also records bounded replay traces. Export with `/router trace export`; for the work profile (`CLAUDE_CONFIG_DIR=~/.claude-team`) the file is `~/.claude-team/router-traces.json`. Retain all incremental export and rollover files. From a source checkout, run `node scripts/replay-traces.mjs ~/.claude-team/router-traces.json`, adding every rollover file as another argument. The export lives beside the selected profile config; the replay CLI is not included in the npm package. Replay checks table fidelity first; evaluation and exposure gates remain unestablished. See [evaluation](evaluation.md#replay-trace-recorder).
- **`auto`:** the stateful engine selects each main-turn model and effort from the configured catalog using classifier demand, a mode margin, and hard/cache constraints. It does not use route tables or mode policy patches. Tier pins set exact demand for one turn, without a mode margin, and still obey hard constraints. A first routed decision can move from a known below-requirement native model to a declared qualifying candidate under the normal switch-tax and cash gates; failures can escalate to stronger eligible candidates. Demand, votes, holds and routed demand persist across turns. If no eligible candidate fits, the native request is kept with reason `no-route-native`; after an observed provider fallback, the rest of that turn stays native, and the next turn can re-enter an eligible route. A model whose turn ended on an API error, or every model of an account with a used-up quota, is held out of its candidates, so the next turn routes around it ([When a model fails](user-guide.md#when-a-model-fails)); the replacement comes from the catalog rather than the `fallbacks` chains, and when the hold ends the ordinary demand, switch-tax and cache gates decide whether the route moves back. A subagent spawn whose routed model is held keeps Claude Code's own model.

Auto asks the active classifier for demand. Configure a classifier credential when the provider requires a key; local Ollama needs no key. Without classifier advice, the engine cannot detect demand and holds the startup route; a qualifying startup capability move based on the prompt tier may still occur.

Auto ranks models using per-effort capabilities from your profile's `models.<alias>.capability` maps, built-in seeds, or benchmark evidence. Without any of these, auto cannot identify a known adequate target; unknown is not zero or proof of adequacy. Built-in Haiku declares `medium: 0` and `high: 1`; Opus declares `medium: 2` and `xhigh: 3`. These are policy seeds, not measured quality. For Codex models, see [bundled and local evidence coverage](evidence.md#codex-model-coverage). Capability maps replace inherited maps atomically; changing a model ID clears stale inherited capabilities. See [capability evidence](providers.md#capability-evidence).

To restrict a model in auto, add `"autoUse": {"cost": "never", "balanced": "recovery"}` to its model entry. Omit a mode for normal eligibility. `never` excludes the physical model, even when it is already running or a tier is pinned. `recovery` makes it eligible on a failure escalation and during the resulting hold, not simply because the prompt is difficult. A tier pin or keyword does not activate or extend recovery eligibility. Other eligibility rules still apply. On an intercepted auto main step, if the native request is also excluded and there is no alternative, the router stops that step instead of sending the excluded model. This is not a provider access control: it does not restrict manual sessions, subagents or a provider substitution after dispatch.

Auto decision rows show demand, target, outcome and move reasons such as `startup`, `upgrade`, `escalation`, `same-route`, `reentry` and `no-route-native`.

`/router on` turns routing on for the session; `/router off` turns it off. `/router engine table|shadow|auto` selects the engine and saves a project override with Undo; `/router mode cost|balanced|quality` selects the mode, and `/router pin <tier>` pins one turn. The pane header carries the same engine choice beside on/off when the line has room for it, and the band shows the engine as a chip only when it is not the `table` default. Evaluation and default cutover remain pending; see [evaluation](evaluation.md). Engine values are case-sensitive.

## Built-in defaults

The default baseline is tier `low`. Each route refers to an alias in `models`.

| Tier     | Model alias | Model ID           | Effort   |
| -------- | ----------- | ------------------ | -------- |
| `micro`  | `haiku`     | `claude-haiku-5-5` | `medium` |
| `low`    | `haiku`     | `claude-haiku-5-5` | `high`   |
| `medium` | `opus`      | `claude-opus-5-5`  | `medium` |
| `high`   | `opus`      | `claude-opus-5-5`  | `xhigh`  |

Every default route names its effort, so no default tier keeps the effort Claude Code sends. The ladder follows Anthropic's published charts. On the OSWorld 2.1 effort chart, Haiku 5.5 at `high` scored above Sonnet 5.5 at `low`, and Haiku at `xhigh` near Sonnet at `medium`, for a fraction of the cost per attempt; OSWorld measures computer use, not coding. On Terminal-Bench 4.0, FrontierCode v1.1, and CursorBench 4.0, Opus 5.5 at `medium` matched or beat Sonnet 5.5 at `xhigh` at 25 to 50% lower cost per task (chart data on anthropic.com/claude-sonnet-5-5). These are routing defaults, not a claim of equal model quality.

`micro` and `low` share a model, so a step between them changes only the effort, as does `medium` to `high`. The policy prices such a step as no cache write, unless effort splits the cache (see [Optional `router.json`](#optional-routerjson)).

To restore the 1.3 ladder, with Sonnet 5.5 at `low` on the session effort and Haiku 5.5 at `low` effort for `micro`:

```json
{
  "routes": {
    "low": { "model": "sonnet", "effort": null },
    "micro": { "model": "haiku", "effort": "low" }
  }
}
```

No default route runs Claude Fable 5.2 (`fable`). It costs twice Opus 5.5 per input and output token, with the same
$0.20 cache read. It costs less per task only against Opus at its top
efforts: on FrontierCode 2.0, Fable at `high` scored 45.3% at $6.72 per task and Opus at `max` 45.5% at $12.82
(Anthropic's system card, Cognition's runs). To run it where Opus would run at `xhigh` or `max`:

```json
{ "routes": { "high": { "model": "fable", "effort": "high" } } }
```

Fable 5.2 requires 30-day data retention (no zero data retention) and has separate, lower rate limits than Opus 5.5.
A switch to or from it starts a new prompt cache, as any model switch does; its cache writes cost twice Opus's.

Default model settings:

| Alias    | Input / output / cache read, USD per million tokens | Context window | Billing | Effort levels                           |
| -------- | --------------------------------------------------- | -------------- | ------- | --------------------------------------- |
| `fable`  | 8 / 40 / 0.2                                        | 1,000,000      | `plan`  | `low`, `medium`, `high`, `xhigh`, `max` |
| `opus`   | 4 / 20 / 0.2                                        | 1,000,000      | `plan`  | `low`, `medium`, `high`, `xhigh`, `max` |
| `sonnet` | 2 / 10 / 0.1                                        | 1,000,000      | `plan`  | `low`, `medium`, `high`, `xhigh`, `max` |
| `haiku`  | 0.1 / 0.5 / 0.01                                    | 1,000,000      | `plan`  | `low`, `medium`, `high`, `xhigh`, `max` |

Prices are configured list-price inputs for estimates. They are not a subscription bill or a claim of savings. Haiku 5.5 lists these prices for prompts up to 100,000 tokens and five times each of them, cache reads and writes included, above that. Its default `longContext` is `{ "above": 100000, "multiplier": 5 }`: a request whose prompt, counting input, cache reads and cache writes, is over `above` tokens is priced at `multiplier` times every rate. Every estimate prices through it. Set `"longContext": null` to remove it, for example when you point the `haiku` alias at another model with `id`. A model with `"efforts": []` receives no effort field. A route in `router.json` without an `effort` takes the effort of that tier's default route. To keep the session effort, clamped to what the model supports, set `"effort": null`, for example `"routes": { "high": { "model": "opus", "effort": null } }`. A 1.3 file whose `low` route had no `effort` kept the session effort; in 1.4 it runs at `high` until you add `"effort": null`.

`models.<alias>.strength` declares an ordinal policy rank, not a measured quality score. Built-in Claude ranks are
Haiku 1, Sonnet 2, Opus 3 and Fable 4. Cross-model capability comparisons require both ranks; equal ranks compare
supported effort. Prices affect economics only, never establish strength. A custom model without a rank stays
unordered, even when priced. Set explicit ranks in mixed profiles when strength-based continuation/observed upgrades
should recognize their intended order. An accepted ops work phase may still nominate its explicit debug/code cell
at unknown order, subject to the existing lateral gates; inherited generic cells get no such exception. Changing a preset alias to another model ID drops its inherited rank unless
you explicitly provide `strength`; changing its tariff does not. Known `[1m]` context hints retain identity.

## Activity routing

The classifier names the task goal separately from its current phase. The existing `activities` matrix still selects routes; a supported command-only phase can select `ops` without changing the goal. For goal `ops`, accepted `reason` selects the same-tier `debug` preference, and `produce` selects `code`, after mode transformation. Unclear/report phase retains an eligible continuation or uses the fresh generic baseline, not a new ops discount. `activityRouting` decides what the router does with it. [Activity routing](activity-routing.md) explains the defaults for end users.

| `activityRouting` | Behavior                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------ |
| `off`             | Does not ask the activity: the classifier is asked for the tier only. The base routes run. |
| `on`              | The default since 1.7. Applies the `activities` overrides below.                           |

A `router.json` that still sets `"shadow"`, a mode removed in 1.10.1, is read as not setting it: the default, `on`, runs, and the next save from the pane drops the value.

The seven activities are `code`, `debug`, `explore`, `plan`, `review`, `ops`, and `docs`. The classifier may also answer `uncertain`. In `on`, an activity applies only when its probability is at least `policy.activityMass`. Below that, or on `uncertain`, a new task goes back to its base route if the move passes the cache checks. On the running task the activity can move either way during the turn; see [Changes during a task](user-guide.md#changes-during-a-task). When the classifier gives no usable activity answer, the running activity stays and the tier answer still applies. When it gives no answer at all, the running route stays, until an [outage](user-guide.md#when-the-classifier-gives-no-advice) hands the turn to your session's model. In `off`, the base route runs.

`activities` maps an activity to a tier to a route override. An override may set `model`, `effort`, or both. A field it leaves out comes from the built-in override for that cell, or from the tier's own route, the **base route**, where there is none:

```
route(tier, activity) = { ...routes[tier], ...activities[activity][tier] }
```

The built-in overrides run only with `activityRouting: "on"`. A `·` cell uses the base route:

| Activity                          | `micro`        | `low`             | `medium`         | `high`       |
| --------------------------------- | -------------- | ----------------- | ---------------- | ------------ |
| Base route                        | Haiku · medium | Haiku · high      | Opus · medium    | Opus · xhigh |
| `code`, `debug`, `plan`, `review` | ·              | **Sonnet · high** | ·                | ·            |
| `ops`                             | ·              | ·                 | **Haiku · high** | ·            |
| `explore`, `docs`                 | ·              | ·                 | ·                | ·            |

- `code`, `debug`, `plan`, `review` at `low` run on Sonnet at `high`. Coding is where Haiku 5.5 trails most (Terminal-Bench 4.0: Haiku 39.2%, Sonnet 70.6%). Sonnet at `medium` scored below Haiku at `high` on FrontierCode Main (about 37% against 42%); at `high` it scored about 49%.
- `ops` at `medium` runs on Haiku at `high`. Command runs last long enough for Haiku to repay its cache write: about 4 requests from Opus at 350,000 tokens of context, against a median run of 6 to 11 requests in one developer's sessions. Haiku is weaker on multi-step tool work (OSWorld 2.1: about 61% against 79% for Opus at `medium`), so `ops` at `high` stays on Opus, and repeated tool errors move an `ops` turn to the `high` route.
- `explore` and `docs` keep the base routes: moving them saved nothing in that replay, and Haiku scores lower on research benchmarks (Humanity's Last Exam with tools: 50.1% against 63.0% for Opus at `medium`).

These are vendor benchmarks and a list-price replay, not measurements of this router, and they are not a claim of equal quality. The overrides add one (model, effort) pair the base routes do not use, Sonnet at `high`. It is the only route on Sonnet, so activity routing adds one cache. [Activity routing](activity-routing.md) has the evidence per cell and its limits.

A user file merges over these overrides one field at a time, as `routes` does. This sets only the effort of the built-in `code` override at `low`, so the cell runs Sonnet at `xhigh`, and adds a new override at `high`:

```json
{
  "activities": {
    "code": { "low": { "effort": "xhigh" }, "high": { "effort": "max" } }
  }
}
```

An override for a cell with no built-in names both fields, or inherits the missing one from the base route. This runs `docs` at `medium` on Sonnet at the base route's `medium` effort:

```json
{ "activities": { "docs": { "medium": { "model": "sonnet" } } } }
```

- `effort: null` keeps the session effort, as in `routes`.
- A cell in the profile file cannot be `null`. Set it to the base route to run that route explicitly. In [project routing settings](#project-routing-settings), a `null` cell follows the tier’s route as it changes. The pane stores this when you choose **Use tier model** and Save.
- An override applies to whatever the tier's route is. If you move `routes.low` to Opus, the built-in `code` override at `low` still runs Sonnet. Set it to match, or remove it.
- Unknown activities and tiers, unknown model aliases, and invalid efforts make the file invalid, like any other invalid setting. The pane refuses to save one and names it, such as `activities.code.low.model is not in models`.
- The Routes tab counts the prompt caches the routes use: one per model on Opus 5.5, Sonnet 5.5, Haiku 5.5 and Fable 5.2, one per (model, effort) pair on a provider that caches each effort apart.

`policy.activityMass` (default `0.6`) is the lowest probability at which an activity applies. The Policy tab sets it under **Activities**, from 50% to 80%. It has not been tuned on any classifier, and the probe results do not record probabilities, so there is no data to tune it on yet.

Switch the mode with `/router activities off|on`, or with the **Activity routing** selector at the top of the Routes tab. The command saves a project override at once; the selector joins the routing draft until **Save**. Choosing `on` explicitly overrides a lower-layer `off`.

**Upgrade from 1.6.** 1.6 asked the activity but ran the base routes, with Sonnet at `medium` in every override. A file with `"activityRouting": "off"` keeps it; any other file now runs `on`. Run `/router activities off` after upgrading to keep 1.6's routes. A session started on Sonnet 5.5 now starts with routing on, because Sonnet runs the `code` cell at `low`; to stay on Sonnet in that session, choose it with `/model` or run `/router off`, and run `/router activities off` to make future Sonnet sessions start with routing off. Cells you saved stay as written. A cell that sets one field takes the other from 1.7's built-in for that cell, or from the base route where 1.7 has none (`explore` and `docs` at `medium`, `docs` at `low`). 1.6's overrides in those cells and in `ops` at `medium` were Sonnet · medium, so such a cell can now run another model or effort; write both fields to keep 1.6's route. A 1.6 removal of a built-in that 1.7 no longer has, such as `docs` at `low`, stays in the file as the tier's route; its cell on the Routes tab says "same as the tier’s model: no effect", and **Use tier model** drops it.

**Rollback.** To go back to 1.6 behavior without downgrading, set `"activityRouting": "off"`. Router 1.6 reads the same keys; under 1.6 a file without `activityRouting` runs 1.6's default. Router 1.10.0 and earlier reset the activity stats store that this version writes without a `shadow` key. Router 1.5 rejects unknown keys and makes routing unavailable. Before you install 1.5 again, remove `activities`, `activityRouting`, and `policy.activityMass` from `router.json`.

## Classifiers

`classifier` names the active entry of `classifiers`. Each entry names its wire protocol in `api`: `system-one` for Jev, Clef, Clef Flash, Clef Omni, Valar Joey and Valar Elephant, `openai-decisions` for OpenAI, and `ollama` for a local Ollama server. Every protocol is converted to the same advice, so the routing policy does not change with the classifier. Unless `activityRouting` is `off`, each one is also asked for the turn's [activity](#activity-routing); the answer is optional, and a missing or malformed one keeps the activity already running. Cloudflare wraps the System One answer in `{ result, success, errors }`; Router reads both forms.

| `classifier` | Endpoint                                                                                                 | Request `model` | Key option             | `timeoutMs` |
| ------------ | -------------------------------------------------------------------------------------------------------- | --------------- | ---------------------- | ----------: |
| `jev`        | `https://api.typesafe.ai/v1/systemone`                                                                   | `jev-1.14.0`    | `typesafe_api_key`     |      `1500` |
| `clef`       | `https://api.cloudflare.com/client/v4/accounts/{cloudflare_account_id}/ai/run/@cf/cloudflare/clef`       | `clef`          | `cloudflare_api_token` |      `3000` |
| `clef-flash` | `https://api.cloudflare.com/client/v4/accounts/{cloudflare_account_id}/ai/run/@cf/cloudflare/clef-flash` | `clef-flash`    | `cloudflare_api_token` |      `3000` |
| `clef-omni`  | `https://api.cloudflare.com/client/v4/accounts/{cloudflare_account_id}/ai/run/@cf/cloudflare/clef-omni`  | `clef-omni`     | `cloudflare_api_token` |      `3000` |
| `openai`     | `https://api.openai.com/v1/decisions`                                                                    | `gpt-6-luna`    | `openai_api_key`       |      `3000` |
| `valar-joey` | `https://api.valarhq.ai/v1/decisions`                                                                    | `joey-1`        | `valar_api_key`        |      `3000` |
| `valar-elephant` | `https://api.valarhq.ai/v1/decisions`                                                                | `elephant-1`    | `valar_api_key`        |      `3000` |
| `ollama`     | `http://127.0.0.1:11434/api/chat`                                                                        | `qwen3.5:9b`    | none                   |      `5000` |

`jev` is the default. Select another one with a row on the pane's **Classifier** tab, or in `router.json`:

```json
{ "classifier": "clef-flash" }
```

An entry has six fields: `label` (the name the band and pane show), `api`, `endpoint`, `model`, `keyOption`, and `timeoutMs`. An entry without `api` speaks `system-one`. `endpoint` must use `https`; plain `http` is accepted only for `localhost`, `127.0.0.1`, or `[::1]`, because the key travels with each request. A `{name}` in `endpoint` is filled from the plugin option of that name, URL-encoded. `keyOption` names the plugin option sent as the bearer token, or is `null` when the service takes no key. Override one field of a built-in entry and the rest stay, for example `"classifiers": { "clef": { "timeoutMs": 4000 } }`.

You can add an entry for another service that speaks one of the three protocols. Its `keyOption` and endpoint placeholders must be one of `typesafe_api_key`, `cloudflare_api_token`, `cloudflare_account_id`, `openai_api_key`, or `valar_api_key`, or `null` for no key. Claude Code lets a Mod read only the options its manifest declares and environment variables it names in code, so an entry cannot bring a key of its own. Nor can it add request headers. Override a classifier endpoint only in a trusted profile and only with a service you trust to receive the configured key and prompt text. For example, a company proxy in front of Jev:

```json
{
  "classifier": "jev-proxy",
  "classifiers": {
    "jev-proxy": {
      "label": "Jev",
      "endpoint": "https://jev-proxy.example.internal/v1/systemone",
      "model": "jev-1.14.0",
      "keyOption": "typesafe_api_key",
      "timeoutMs": 1500
    }
  }
}
```

The active classifier receives the current prompt and recent dialogue, as described in the [architecture](architecture.md#request-flow). Give a Cloudflare token Workers AI permissions only. The routing policy thresholds were tuned against Jev, and `activityMass` against none; another classifier's probabilities can place the same prompt differently.

To check a classifier outside Claude Code, run `node scripts/probe-classifier.mjs [classifier]` from a checkout. It reads `router.json` and the upper-case variables `TYPESAFE_API_KEY`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `OPENAI_API_KEY`, and `VALAR_API_KEY` from the environment or `./.env`; it does not read plugin options or the `CLAUDE_PLUGIN_OPTION_*` names. It sends the router's real request and prints the status, latency, and parsed answer. On a parse failure it can print part of the provider response; check output for sensitive data before sharing it. `node scripts/probe-activity.mjs [classifier]` does the same for the activity question with the [probe set](evaluation.md#activity-probe-set).

### OpenAI

`openai` sends the prompt and recent dialogue to OpenAI's Decisions API, `POST /v1/decisions`, with `gpt-6-luna`. Save an OpenAI API key in `openai_api_key`. The Decisions API is in public beta, and this adapter follows its guide, not a live check of every response shape.

### Valar

`valar-joey` (`joey-1`) and `valar-elephant` (`elephant-1`) use the [Valar Decisions API](https://docs.valarhq.ai/api-reference/decisions-api/create-a-decision) in its default `asap` window. Save a Valar API key with Decisions access as `valar_api_key` or export `VALAR_API_KEY`. A key you already use for Valar generation can also be supplied explicitly if it has Decisions access. Router does not read ValarCode login or proxy credentials, or reuse OpenAI or Claude's generation credentials automatically.

Choose **Valar Joey** or **Valar Elephant** on the **Classifier** tab, or set `"classifier": "valar-joey"` or `"classifier": "valar-elephant"` in the selected router file. The execution provider stays the same, and the selected classifier alone receives bounded prompt text at `api.valarhq.ai`. A rejected key, unavailable model, or timeout follows Router's [no-advice behavior](user-guide.md#when-the-classifier-gives-no-advice); it does not send the prompt to another classifier. See [Valar pricing](https://docs.valarhq.ai/pricing-for-agents.md) for current rates.

### Ollama

`ollama` needs no key and keeps the text on this machine. Run `ollama serve`, pull the model named in `model`, and select the classifier. `model` is any tag you have pulled, such as `qwen3.5:9b`; change it under `classifiers.ollama.model`. Plain `http` works only on `localhost`, `127.0.0.1`, or `[::1]`, so a server on another machine needs an `https` endpoint, and the prompt text then leaves this machine. Each request turns thinking off. The activity is a second request, sent after the route answer parses and only when at least 300 ms of the deadline remain; if it fails, the turn keeps the running activity and the classifier is not counted as failed. If Ollama rejects that setting for a model, the request fails and the router keeps the baseline. Ollama unloads an idle model after its keep-alive period, and the first request after that can exceed `timeoutMs` while the model loads; the router then keeps the baseline for that turn.

## Subagent routing

`subagentRouting` gives each subagent one model when it starts, as the router gives each main turn one. It never changes the model between a subagent's steps: that would rewrite its context cold. With `CLAUDE_CODE_SUBAGENT_MODEL=sonnet`, agents that name no model already run on Sonnet. The router chooses per task instead: Haiku for exploration, Opus only for clearly hard work, Sonnet for the rest. It also routes the built-in Explore and Plan agents, which ignore that variable.

| `subagentRouting` | Behavior                                                                                  |
| ----------------- | ----------------------------------------------------------------------------------------- |
| `off`             | Asks nothing, records nothing. Every agent runs on the model Claude Code gives it.        |
| `on`              | The default. Sends the decided model, which Claude Code uses in place of the agent's own. |

A file that still sets `"shadow"` is read as not setting it, so subagents are routed (`on`).

**Which agents are routed.** The router reads the definition file of the agent being started: a plugin agent's file under the plugin's install path, a project agent's under `.claude/agents`, your own under `~/.claude/agents`. It routes the agent when its frontmatter:

- names no `model`;
- says `model: inherit`, which means "the main conversation's model", and the router routes that too;
- or sets `modelRouting: auto`. The agent's `model` is then what it runs on without the router.

An agent whose `model` names a model, such as `model: haiku`, keeps it. The Usage tab counts it as `pinned`. An agent whose file the router cannot find or read keeps its model as `unknown`; so does a plugin that keeps its agents outside `agents/`. Claude Code ignores frontmatter keys it does not know, so `modelRouting: auto` changes nothing without the router. To let the router choose a pinned agent's model, add the key to the agent's frontmatter:

```yaml
---
name: runner
model: haiku # without the router
modelRouting: auto # the router may choose
---
```

These agents always keep their model:

- a fork;
- an Agent call that names a `model`;
- a teammate;
- a workflow `agent({ model })`: the script chose it. A workflow `agent()` without a model is classified like `general-purpose`, unless you set `workflow-subagent` to `null` under `subagents.types`;
- a resumed subagent: it runs on the model of its first spawn, and Claude Code lets a hook only refuse a resume;
- a built-in agent other than Explore, Plan and general-purpose: its definition is not on disk.

```json
{
  "subagentRouting": "on",
  "subagents": {
    "types": {
      "Explore": "haiku",
      "Plan": "classify",
      "general-purpose": "classify"
    },
    "light": "haiku",
    "standard": "sonnet",
    "heavy": "opus",
    "heavyMass": 0.8
  }
}
```

The values above are the defaults.

Workflow agents are routed by default, classified like `general-purpose`. The key is the engine's own name for them, `workflow-subagent` (whatever type the script gives an agent does not apply to it); its value is a models key, `classify`, or `null` to keep Claude Code's pick:

```json
{ "subagents": { "types": { "workflow-subagent": null } } }
```

- `types` overrides the rule for an agent type: a models key, `classify`, or `null` to never route it. A user file adds to the defaults. A key without a colon matches only Claude Code's built-in of that name, such as `Explore`; a project agent named `Explore` replaces the built-in and follows its own definition. A `plugin:name` key matches only that plugin's agent. A listed type is routed even if its definition pins a model.
- `classify` asks the active classifier, once, with the task's description and prompt. It sends no history and no tool results. The task runs on `heavy` when the classifier gives `high` at least `heavyMass`. It runs on `light` for exploration (the `explore` activity above `policy.activityMass`) or the `micro` tier. Everything else runs on `standard`. Every routed agent not listed in `types` is classified. In `on` the spawn waits up to the classifier's `timeoutMs`, at most 3 seconds.
- A classifier failure or a missing key keeps the model Claude Code gives the agent, and so does a model that `availableModels` blocks, or settings the router cannot read. So does routing off: `/router off`, or a `/model` choice.
- A spawn sets a model, not an effort. An agent's `effort` frontmatter still applies.

The Usage tab's **SUBAGENTS** section shows, per agent type, what routing cost against the model Claude Code would have used, and which agents passed through and why. [Evaluation](evaluation.md#subagent-routing) says what to look for. To stop it, set `"off"`. Router 1.8 rejects both keys as unknown, so remove `subagentRouting` and `subagents` before you downgrade. Subagent routing needs the `agent.spawn` hook: it was checked live on Claude Code 2.1.321.

## Optional `router.json`

Start with the setting you need and leave the rest at defaults. For example, require three votes before moving to a cheaper tier and allow Jev up to two seconds:

```json
{
  "classifiers": { "jev": { "timeoutMs": 2000 } },
  "policy": { "downgradeVotes": 3 }
}
```

The Mod validates the whole file. Unknown keys and invalid values make routing unavailable with a general configuration error. Retired gateway keys and the 1.1 `jev` section trigger a migration instruction. The migration command reports an invalid setting path and does not print its value.

| Section                        | Supported fields                                                                                                                                                                                                                                                                                                                                                                                   | Defaults                                                     |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `baselineTier`                 | `micro`, `low`, `medium`, `high`                                                                                                                                                                                                                                                                                                                                                                   | `low`                                                        |
| `routes.<tier>`                | `model`, optional `effort` (a level, or `null` for the session effort)                                                                                                                                                                                                                                                                                                                             | As in the route table above                                  |
| `activityRouting`              | `off`, `on`                                                                                                                                                                                                                                                                                                                                                                                        | `on`                                                         |
| `mode`                         | `cost`, `balanced`, `quality` ([Routing modes](routing-modes.md))                                                                                                                                                                                                                                                                                                                                  | `balanced`                                                   |
| `modes.<cost\|quality>.policy` | any `policy` field, used while that mode is active                                                                                                                                                                                                                                                                                                                                                 | [Routing modes](routing-modes.md#policy-per-mode); not tuned |
| `activities.<activity>.<tier>` | optional `model` and `effort`, as in `routes`                                                                                                                                                                                                                                                                                                                                                      | The overrides in [Activity routing](#activity-routing)       |
| `models.<alias>`               | `id`, `input`, optional `output`, `cacheRead`, optional `longContext` (`above`, `multiplier`, or `null`), optional `offPeak` (`multiplier`, `peakDays` as UTC weekdays 0–6 from Sunday, `peakHoursUtc` as `[from, to)` hour ranges, or `null`), `contextWindow`, `billing`, `efforts`, optional `strength`, optional `capability`, optional `autoUse`, `imageInput`, optional `account`, optional `requiresOwnHistory` | Four defaults above                                          |
| `fallbacks.<alias>`            | A list of `alias` or `alias@effort` entries: the models that stand in when `<alias>` is held out                                                                                                                                                                                                                                                                                                   | `{}` (none)                                                  |
| `accounts.<name>.reset`        | `monthly` (day 1-28) and `tz` (an IANA time zone)                                                                                                                                                                                                                                                                                                                                                  | `{}` (none)                                                  |
| `cache`                        | `mode`, `effortScope`, `writeMultiplier`, `ttlMs`, `warmMarginMs`                                                                                                                                                                                                                                                                                                                                  | `5m: 1.25`, `1h: 2`; `300000` / `3600000` ms; `30000` ms     |
| `policy`                       | Fields below                                                                                                                                                                                                                                                                                                                                                                                       | Values below                                                 |
| `classifier`                   | An id in `classifiers`                                                                                                                                                                                                                                                                                                                                                                             | `jev`                                                        |
| `classifiers.<id>`             | `label`, `api`, `endpoint`, `model`, `keyOption`, `timeoutMs`                                                                                                                                                                                                                                                                                                                                      | [Classifiers](#classifiers) above                            |
| `context`                      | `recentTurns`, `maxTextChars`                                                                                                                                                                                                                                                                                                                                                                      | `6`, `1200`                                                  |
| `subagentRouting`              | `off`, `on`                                                                                                                                                                                                                                                                                                                                                                                        | `on`                                                         |
| `subagents`                    | `types` (type → models key, `classify` or `null`), `light`, `standard`, `heavy`, `heavyMass`                                                                                                                                                                                                                                                                                                       | [Subagent routing](#subagent-routing)                        |

Policy defaults:

| Field                   | Default | Meaning                                                                                              |
| ----------------------- | ------: | ---------------------------------------------------------------------------------------------------- |
| `upgradeVotes`          |     `2` | Consecutive supporting votes before an upgrade; one before a history's first measured reply.         |
| `upgradeBase`           |  `0.75` | Minimum probability mass required for an upgrade.                                                    |
| `upgradeSlope`          |  `0.15` | Maximum increase to the upgrade bar from estimated switching cost.                                   |
| `upgradePivotUsd`       |   `0.5` | Cost scale used by the upgrade bar. Must be positive.                                                |
| `jumpConfidence`        |  `0.95` | Support for a two-tier jump without waiting for votes.                                               |
| `downgradeVotes`        |     `2` | Consecutive supporting votes before a downgrade; one before a history's first measured reply.        |
| `downgradeMass`         |   `0.9` | Minimum probability mass at or below the target tier required for a downgrade.                       |
| `downgradeSlope`        |  `0.08` | Maximum increase to the downgrade bar from estimated switching cost.                                 |
| `downgradePivotUsd`     |   `0.5` | Cost scale used by the downgrade bar. Must be positive.                                              |
| `downgradeHorizonTurns` |     `5` | Later turns included in a downgrade payback estimate.                                                |
| `continuationMass`      |   `0.7` | Advice probability at which a new prompt counts as the running task, not a new one.                  |
| `escalationHoldTurns`   |     `2` | Decisions held after a repeated tool error escalates the route; each turn and in-turn review counts. |
| `cashCapUsd`            |     `2` | Maximum estimated cold cache write for a `credits` model. It does not cap output or session spend.   |
| `activityMass`          |   `0.6` | Minimum probability for the classifier's activity to apply. Not tuned on any classifier.             |
| `reviewEveryRequests`   |     `4` | Requests between classifier reviews inside a turn; `0` turns them off. Not tuned.                    |
| `minDwellRequests`      |     `8` | Requests after a model change before a cheaper route on the same task. Not tuned.                    |

The pane saves a subset of these settings as [project routing overrides](#project-routing-settings). **Routes** and **Policy** share one draft. **Mode**, **Engine**, classifier and deadline picks save at once; `/router activities` and `/router engine` use the same store path. A successful save applies from the next turn. Profile-owned settings such as model aliases, classifier definitions and credential bindings still require a direct edit.

The shared `.claude/router.json` can set only `mode`, for example `{ "mode": "cost" }`. See [Project routing settings](#project-routing-settings) for the optional local file, stored overrides and what wins.

Opus 5.5, Sonnet 5.5, Haiku 5.5 and Fable 5.2 keep one prompt cache across effort levels, so the policy prices an effort-only move, such as Opus at `medium` to Opus at `high`, as no cache write. Transcripts support that price, with limits; see [What we do not know yet](activity-routing.md#what-we-do-not-know-yet). On Amazon Bedrock, Google Cloud, Microsoft Foundry, a custom `ANTHROPIC_BASE_URL`, or with `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS`, each effort has its own cache and the move pays its write. A HIPAA configuration cannot be detected; the router then prices those moves as free.

Native cache freshness is unknown after 270 seconds or after a history reset. Claude usage does not report the cache TTL. The policy evaluates price bounds for five-minute and one-hour writes, but the one-hour case is not observed fact. See the [architecture](architecture.md#cache-and-cost) for the estimate rules.

### Accounts and fallback chains

When a model is held out of routing ([When a model fails](user-guide.md#when-a-model-fails)), its turn can run a stand-in you choose. Four settings describe it. This file is valid on the default Anthropic profile as it stands, because each added model is defined in full (`id`, prices, `contextWindow`, `billing`, `efforts`). Under a provider profile that already defines `glm` or `k3`, a shorter entry such as `"glm": { "account": "zai" }` is enough:

```json
{
  "fallbacks": {
    "opus": ["glm@max", "sonnet"],
    "sonnet": ["glm@high"]
  },
  "models": {
    "glm": {
      "id": "glm-5.3[1m]",
      "input": 1.4,
      "output": 4.4,
      "cacheRead": 0.26,
      "contextWindow": 1000000,
      "billing": "credits",
      "efforts": ["low", "high", "max"],
      "account": "zai"
    },
    "k3": {
      "id": "kimi-k3.1-pro[1m]",
      "input": 2,
      "output": 10,
      "cacheRead": 0.2,
      "contextWindow": 1048576,
      "billing": "credits",
      "efforts": ["low", "high", "max"],
      "requiresOwnHistory": true
    }
  },
  "accounts": {
    "zai": { "reset": { "monthly": 1, "tz": "UTC" } }
  }
}
```

- **`fallbacks`:** per source model key, an ordered list of targets; the router takes the first one that is allowed and not held. An entry is `alias` or `alias@effort`; the effort must be one of the target's `efforts`. A bare `alias` runs at the source's effort; one the target does not support moves down to the nearest it does, or to its lowest when none is below. A target is a route of its own and need not appear in any tier. The list is not followed through: a target's own chain is not used. Subagents and the `auto` engine use no chains.
- **`models.<alias>.account`:** the quota account the model belongs to, a name of letters, digits, dots, dashes and underscores. A model with `billing: "plan"` is on the account `plan` by default; any other model is its own account, named by its key. `plan` is the Claude plan's account, so a credits model cannot use it, and a credits model keyed `plan` must set another account. Models that share an account are held out together when its quota is used up.
- **`accounts.<name>.reset`:** `{ "monthly": <1-28>, "tz": "<IANA zone>" }`, the day a monthly spend limit resets. Only a failure whose text names a spend cap (such as "spend limit") uses it. With a reset date, that hold lasts until the reset, midnight in `tz` on that day; without one it lasts 24 hours and the next turn after it tries again. In both cases the router also tries the account before the hold ends: after 1 hour, then at doubling waits (2, 4, 8, 16 hours) up to once a day, and an answer ends the hold early. A balance hold is tried the same way ([When a model fails](user-guide.md#when-a-model-fails)); no setting changes these times.
- **`models.<alias>.requiresOwnHistory`:** `true` for a model that reads only its own thinking history. The Kimi preset sets it ([providers](providers.md#kimi-and-history)). The router never switches into or out of it from another model in a fallback or nearest-tier stand-in.

Each of these makes the file invalid, and routing unavailable, until fixed. The message names the setting, never its value:

| Message                                                                                          | Cause                                                                                       |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `fallbacks.<alias> is not in models`                                                             | The source key is not a model.                                                              |
| `fallbacks.<alias> must be a list`                                                               | The value is not a list.                                                                    |
| `fallbacks.<alias>[i] must be a models key or models key@effort`                                 | An entry is not a string of that shape.                                                     |
| `fallbacks.<alias>[i] is not in models`                                                          | A target key is not a model.                                                                |
| `fallbacks.<alias>[i] is the model it stands in for`                                             | A model lists itself.                                                                       |
| `fallbacks.<alias>[i] is listed twice`                                                           | A target appears twice in one chain.                                                        |
| `fallbacks.<alias>[i] effort is not supported by its model`                                      | The effort is not in the target's `efforts`.                                                |
| `fallbacks.<alias> mixes a model that requires its own history with another model`               | A chain holds such a model together with another.                                           |
| `models.<alias>.account must be a name of letters, digits, dots, dashes and underscores`         | A bad account name.                                                                         |
| `models.<alias>.account must not be plan for a credits model: plan is the Claude plan's account` | A credits model names the account `plan`, or is keyed `plan` without an account of its own. |
| `models.<alias>.requiresOwnHistory must be a boolean`                                            | Not `true` or `false`.                                                                      |
| `accounts.<name>.reset.monthly must be a day from 1 to 28`                                       | The day is not a whole number from 1 to 28.                                                 |
| `accounts.<name>.reset.tz must be an IANA time zone`                                             | The zone is missing or unknown.                                                             |

The pane reads these settings but does not write them: **Routes** shows the chains in **FALLBACKS**, **Now** shows what is held. Edit the file directly.

## Convert an older `router.json`

Router 1.1 kept the Jev settings in a `jev` section. The current version reads `classifiers.jev` instead and makes routing unavailable while a `jev` section remains. Run the migration command below on the file. It moves `jev.endpoint`, `jev.model`, and `jev.timeoutMs` to `classifiers.jev`, keeps everything else, and writes an exact-byte `router.json.v1.1.backup`. A file without a `jev` section needs no change.

## Convert a v0.8 configuration

The `router.json` converter changes only that file. It does not remove Claude Code gateway settings. Remove them before the first native session.

A marketplace install keeps the plugin ID `router@alexei-led-claude-router`: update it and keep it enabled. If you load v1 from a checkout with `--plugin-dir` instead, disable the marketplace install so only one router loads. Set `CLAUDE_CONFIG_DIR` to the intended profile directory first:

```sh
CLAUDE_CONFIG_DIR=/path/to/profile claude plugin disable router@alexei-led-claude-router --scope user
```

Then inspect that profile's `settings.json`. Remove the old `jev-router[1m]` model-picker row and any `model` or `env.ANTHROPIC_MODEL` value set to that alias. Remove `env.ANTHROPIC_BASE_URL` when it points to the router's loopback port. Clear `env.CLAUDE_CODE_GATEWAY_HINT_HEADERS`. Restore or remove a router-specific `statusLine` that points to the deleted script. Remove `env.ENABLE_TOOL_SEARCH` only if the old router setup added it and you do not need it for another reason. Preserve unrelated settings. Set the normal full baseline model, for example `claude-haiku-5-5`.

No conversion is needed if you never created `router.json`. For an existing file, run the migration command that ships with the installed plugin:

```sh
node ~/.claude/plugins/cache/alexei-led-claude-router/router/1.2.0/scripts/migrate-config.mjs ~/.claude/router.json
```

Use the installed version in the path. From a checkout, run `node scripts/migrate-config.mjs ~/.claude/router.json`.

Pass the file under your active profile instead when `CLAUDE_CONFIG_DIR` points elsewhere. The command validates the converted configuration before writing it and creates an exact-byte `router.json.v0.8.backup` for a v0.8 file, or `router.json.v1.1.backup` for a 1.1 file. It refuses to overwrite an existing backup and to write through a symlink; it writes the converted file beside the original and renames it into place. Route, model-price, cache, and policy overrides remain in the converted file.

The converter removes old gateway and logging settings, request-feature fields, and model output caps. It moves `gateway.baselineTier` to top-level `baselineTier` and the `jev` section to `classifiers.jev`. It stops without writing when it finds an unsupported old field or invalid setting.

Node.js 22 or later is needed only for this migration command and project development. Claude Code runs the Mod. Node is not a routing service.
