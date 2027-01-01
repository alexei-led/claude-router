# Configuration

Router works without a settings file. To change a default, write only the keys you want to change. This page lists every key, its default and what overrides it.

## Files and precedence

Your settings live in one profile file. The directory is `CLAUDE_CONFIG_DIR` when set, else `~/.claude`. If `HOME` is empty or unset, Router uses `USERPROFILE` as the home directory (as on Windows).

| Provider | Profile file | If the file is missing |
| --- | --- | --- |
| Anthropic | `router.json` | Built-in defaults run |
| Any other | `<provider>-router.json` | Routing is unavailable |

[Providers](providers.md#select-a-provider) explains how to select one. This page says `router.json` for the selected file.

A later layer overrides an earlier one:

```mermaid
flowchart TD
  D["1. Defaults<br/>per provider"] --> P["2. Profile<br/>router.json"]
  P --> S["3. Shared file<br/>mode only"]
  S --> L["4. Local file<br/>routing keys"]
  L --> O["5. Overrides<br/>pane, /router"]
  O --> U["6. Setup<br/>/router use"]
  U --> M["7. Session<br/>/router mode"]
  classDef core fill:#ecfdf5,stroke:#059669,color:#064e3b
  classDef store fill:#fff7ed,stroke:#ea580c,color:#431407
  classDef ext fill:#eef2ff,stroke:#6366f1,color:#1e1b4b
  class D,P core
  class S,L ext
  class O,U,M store
```

Layers 3 to 5 are [project settings](#project-routing-settings). Layer 6 is the [setup](#setups) the session uses, if any. Layer 7 changes only `mode`, and `/router mode default` clears it. A [pin or prompt keyword](user-guide.md#change-routing) changes one turn, not a setting.

How a file merges:

- An object merges key by key. A number, string or list replaces the default.
- `models.<alias>.capability` is the exception: your map replaces the whole default map.
- A key you leave out keeps the value of the layer below.

To apply an edit, run `/reload-plugins` or start a new session.

**If the file is invalid,** routing is unavailable and Claude Code's model runs. An unknown key or one bad value is enough. The notice names the file and the setting, never its value:

```text
invalid router configuration in ~/.claude/router.json: autoTuning.qualityHeadrom is not a known key; the installed plugin may be older than the file
```

For an unknown key, check the spelling, then [update the plugin](user-guide.md#update-or-stop): a file written for a newer Router has keys that an older one does not know. For a file that is not JSON, the notice gives the line and column when the parser states them.

To check an edit to `router.json` without a session, run this from the plugin directory or a checkout:

```sh
node scripts/migrate-config.mjs ~/.claude/router.json
```

It prints the setting's path and never its value, such as `fallbacks.opus[0] is not in models`. It checks against the Anthropic defaults, so do not use it on another provider's file. It rewrites a file only to [convert an old layout](#convert-an-older-file).

Project and local Claude Code settings cannot set `HOME`, `CLAUDE_CONFIG_DIR` or `CLAUDE_ROUTER_PROVIDER`. If one does, routing is unavailable. This stops a repository from redirecting Router to another profile.

### All keys

| Key | Values | Default | Section |
| --- | --- | --- | --- |
| `routingEngine` | `table`, `shadow`, `auto` | `table` | [Routing engine](#routing-engine) |
| `selfRouted` | A list of model names | `[]` | [Models that route themselves](#models-that-route-themselves) |
| `autoPolicy` | `classic`, `effort-first`, `goal-first`, `session`, `episode` | `classic` | [Auto policy](#auto-policy) |
| `autoTuning` | 3 keys | See section | [Auto presets](#auto-presets) |
| `mode` | `cost`, `balanced`, `quality` | `balanced` | [Policy and modes](#policy-and-modes) |
| `modes` | `cost` and `quality` policy | See section | [Policy and modes](#policy-and-modes) |
| `policy` | 16 keys | See section | [Policy and modes](#policy-and-modes) |
| `consultant` | 6 keys | See section | [Consultant](#consultant) |
| `keepWarm` | `on`, `off` | `on` | [Keeping the cache warm](#keeping-the-cache-warm) |
| `baselineTier` | `micro`, `low`, `medium`, `high` | `low` | [Built-in defaults](#built-in-defaults) |
| `routes` | One route per tier | See section | [Built-in defaults](#built-in-defaults) |
| `activityRouting` | `on`, `off` | `on` | [Activity routing](#activity-routing) |
| `activities` | Route overrides | 5 activities | [Activity routing](#activity-routing) |
| `models` | One entry per alias | 4 Claude models | [Models and prices](#models-and-prices) |
| `cache` | 5 keys | `explicit` mode | [Cache behavior](#cache-behavior) |
| `classifier` | An id in `classifiers` | `jev` | [Classifiers](#classifiers) |
| `classifiers` | One entry per id | 8 entries | [Classifiers](#classifiers) |
| `context` | 4 keys | See section | [Classifiers](#classifiers) |
| `subagentRouting` | `on`, `off` | `on` | [Subagent routing](#subagent-routing) |
| `subagents` | 5 keys | See section | [Subagent routing](#subagent-routing) |
| `fallbacks` | One list per alias | `{}` | [Accounts and fallback chains](#accounts-and-fallback-chains) |
| `accounts` | One entry per account | `{}` | [Accounts and fallback chains](#accounts-and-fallback-chains) |
| `setups` | One routing patch per name | `{}` | [Setups](#setups) |

Defaults on this page are the Anthropic profile. Another provider replaces `models`, `routes`, `activities`, `subagents` and `cache` ([provider defaults](providers.md#built-in-defaults)). A provider without a preset also starts with `subagentRouting` off.

## Project routing settings

A project can change routing without touching your profile. It cannot add models or classifiers, change an endpoint or name a credential.

| Source | Accepts | Scope |
| --- | --- | --- |
| `.claude/router.json` | `mode` only | Everyone who uses the repository |
| `.claude/router.local.json` (Anthropic) or `.claude/<provider>-router.local.json` | The keys below | Every profile of that provider in this directory |
| Stored overrides from the pane, `/router engine` and `/router activities` | The same keys, `classifier` and [consultant controls](#consultant) | This directory, profile and provider |

The local file accepts `mode`, `routingEngine`, `activityRouting`, `baselineTier`, `routes`, `activities`, `policy`, `modes.<mode>.policy` and `classifiers.<id>.timeoutMs`:

```json
{
  "mode": "balanced",
  "routes": { "high": { "effort": "max" } },
  "activities": { "code": { "low": null } },
  "policy": { "activityMass": 0.7 }
}
```

- An activity cell of `null` uses the tier's route, even when that route changes later. Only project settings and [setups](#setups) accept it.
- `timeoutMs` can be at most 5000 here. A repository cannot make each turn wait longer.
- Router never writes these files. Add the local file to `.gitignore` to keep it private.
- If a file is invalid, Router ignores it, warns, and applies the other layers.
- When a local file applies, a toast names its keys, such as `Project .claude/router.local.json changes routes, classifiers: /router to review`.

**Which directory counts.** It is the directory where you start Claude Code, not the Git root. Your home and profile directories have no project settings. `.claude` and the files in it must be regular, not symlinks. The link check is best effort.

To save, undo or clear stored overrides, see [Edit routes and policy](user-guide.md#edit-routes-and-policy).

## Setups

A setup is a name for a few routing changes on top of your profile. A session switches between them with `/router use <name>`, and goes back with `/router use profile`. The models, accounts, credentials, classifier and consultant stay those of the profile.

```json
{
  "setups": {
    "deep": { "mode": "quality" },
    "cheap": { "mode": "cost", "routes": { "high": { "model": "sonnet", "effort": "xhigh" } } }
  }
}
```

- Only the profile file holds `setups`. A project file and the stored overrides cannot.
- A name is 1 to 24 of `a-z`, `0-9` and `-`, and starts with a letter. `profile` is reserved.
- A setup accepts what the [local project file](#project-routing-settings) accepts: `mode`, `routingEngine`, `activityRouting`, `baselineTier`, `routes`, `activities`, `policy`, `modes.<mode>.policy` and `classifiers.<id>.timeoutMs` (at most 5000).
- Each setup must give a valid configuration on the profile. One broken setup makes the file invalid, and the notice names `setups.<name>` and the setting.
- A setup applies over the project's layers, so it wins over a project file and a stored override for the settings it holds. `/router mode`, a pin, a prompt keyword and `/router effort` still go on top.
- A setup that does not fit a project's layers is refused there with the reason. One that stops fitting or is removed leaves the session on the profile, with one toast.

`/router save <name>` makes a setup from the session without editing a file. It takes the project's stored overrides, the unsaved **Routes** and **Policy** edits, the setup in use and the `/router mode` setting, a later one over an earlier one. Classifier and consultant picks are left out. Router keeps it in its plugin store, for every project of the same profile folder and provider. `/router forget <name>` removes it. A name in `router.json` wins over a saved one, and you remove it in the file.

## Built-in defaults

See [Consultant](#consultant) for its opt-in defaults.

A **route** is a model alias and an effort. Each tier has one:

| Tier | `model` | `effort` |
| --- | --- | --- |
| `micro` | `haiku` | `medium` |
| `low` | `haiku` | `high` |
| `medium` | `opus` | `medium` |
| `high` | `opus` | `high` |

`baselineTier` (`low`) is the tier a session starts from when no route runs its model. [Why these defaults](routing.md#why-these-defaults) gives the reasons.

| Key | Effect |
| --- | --- |
| `routes.<tier>.model` | An alias in `models` |
| `routes.<tier>.effort` | `low`, `medium`, `high`, `xhigh`, `max`, or `null` for the session's effort |

If you leave out `effort`, the tier's default effort stays, except that a built-in `max` [does not move to another family's model](routing.md#what-router-never-picks-by-itself). An effort the model does not support moves down to the nearest one it does, else to its lowest. In a non-Anthropic profile, an unsupported effort makes the file invalid.

This runs `low` on Sonnet at the session's effort:

```json
{ "routes": { "low": { "model": "sonnet", "effort": null } } }
```

No default route runs Claude Fable 5.2. Its input and output prices are twice those of Opus 5.6. It [requires 30-day data retention](https://platform.claude.com/docs/en/models/fable-5-2/overview). Router [never picks it by itself](routing.md#what-router-never-picks-by-itself). To use it for the hardest work:

```json
{ "routes": { "high": { "model": "fable", "effort": "high" } } }
```

## Models and prices

Each `models` entry describes one model. Routes refer to it by alias.

| Key | Required | Effect |
| --- | --- | --- |
| `id` | Yes | The model ID Claude Code requests |
| `input`, `cacheRead` | Yes | USD per million tokens |
| `output` | No | USD per million tokens. Without it, replies have no cost estimate |
| `contextWindow` | Yes | Tokens. Router uses a model up to 80% of its window |
| `billing` | Yes | `plan` or `credits` |
| `efforts` | Yes | Levels the model accepts. `[]` sends no effort |
| `strength` | No | Rank used to compare two models. Higher is stronger |
| `capability` | No | Rating per effort, for `auto` and `shadow` |
| `autoUse` | No | Limits the model in `auto` ([below](#limit-a-model-in-auto)) |
| `imageInput` | No | `false` skips the model when the turn has images |
| `longContext` | No | `{ above, multiplier }`: all rates rise when the prompt is over `above` tokens |
| `offPeak` | No | `{ multiplier, peakDays, peakHoursUtc }`: all rates change outside peak hours |
| `account` | No | Quota account ([below](#accounts-and-fallback-chains)) |
| `cache` | No | This model's own cache estimate ([below](#cache-behavior)) |
| `requiresOwnHistory` | No | `true` if the model reads only its own history ([below](#accounts-and-fallback-chains)) |

A new alias needs every required key. For a built-in alias, write only what changes:

```json
{ "models": { "opus": { "contextWindow": 500000 } } }
```

- `billing: "credits"` turns on the cold-write cap `policy.cashCapUsd`. It does not change a price. Router trusts this value and cannot check your invoice.
- Without `strength`, Router cannot order the model against another one. A price never sets the order.
- If you change `id`, the alias loses its inherited `strength` and `capability`. It keeps its prices and `longContext`. Set new prices, and `"longContext": null` to remove the surcharge.
- `peakDays` lists UTC weekdays, 0 (Sunday) to 6. `peakHoursUtc` lists `[from, to)` hour pairs.

### Built-in prices

USD per million tokens, from [`lib/prices.mjs`](../lib/prices.mjs). They feed estimates. They are not a bill.

| Model | Input | Output | Cache read | `strength` |
| --- | ---: | ---: | ---: | ---: |
| Claude Fable 5.2 (`fable`) | 8 | 40 | 0.2 | 4 |
| Claude Opus 5.6 (`opus`) | 4 | 20 | 0.2 | 3 |
| Claude Sonnet 5.6 (`sonnet`) | 2 | 10 | 0.1 | 2 |
| Claude Haiku 5.5 (`haiku`) | 0.1 | 0.5 | 0.01 | 1 |
| DeepSeek Flash | 0.3 | 1.2 | 0.006 | 1 |
| GLM-5.4 | 1.4 | 4.4 | 0.26 | 2 |
| GLM-5.3-Flash | 0.15 | 0.5 | 0.03 | 1 |
| Kimi K3.1 Pro | 2 | 10 | 0.2 | 1 |
| MiniMax M4 | 0.8 | 3.1 | 0.05 | 1 |
| MiMo V2.6 Pro | 0.435 | 0.87 | 0.0036 | 2 |
| MiMo V2.6 Flash | 0.14 | 0.28 | 0.0028 | 1 |

- **Haiku 5.5** costs five times each rate when the prompt is over 100,000 tokens. Input, cache reads and cache writes all count.
- **DeepSeek Flash** shows peak rates: Monday to Friday, 01:00–04:00 and 06:00–10:00 UTC. Other hours cost half. Router does not know Chinese public holidays and prices them as normal days.
- Claude models have `billing: "plan"`, all five efforts and a 1,000,000-token window. The others have `billing: "credits"`. Their windows are 1,000,000 tokens, or 1,048,576 for Kimi. [Model IDs](providers.md#model-ids) lists their efforts.

### Capability

`capability` rates a model at each effort. `auto` and `shadow` use it. `table` does not. A level is 0 (`micro`), 1 (`low`), 2 (`medium`) or 3 (`high`), in half steps. An effort maps to one level, or to a level per activity:

```json
{
  "models": {
    "sonnet": {
      "capability": { "medium": 1.5, "high": { "default": 2, "code": 2.5 } }
    }
  }
}
```

The numbers show the shape. They are not ratings.

- `default` covers the activities you leave out. An effort you leave out is unknown, not 0.
- Your map replaces all other ratings for that model, so list every effort you want rated. `{}` clears them.
- A `models` section copied from the built-in defaults, current or from an earlier release, carries their `capability`, and that counts as your map. When an entry that also repeats the built-in `id` or `contextWindow` turns other ratings off, `auto` and `shadow` say so once per session and name the file and key. Delete the key unless you mean it. A `capability` on its own draws no warning.
- For a model with `efforts: []`, use the single key `default`.
- A rating for an effort the model does not list makes the file invalid.

[Where a capability comes from](evidence.md#where-a-capability-comes-from) covers the built-in ratings, and [Unrated routes](evidence.md#unrated-routes) the pane's warning.

### Keep prices current

`npm run prices:check` compares `lib/prices.mjs` with the vendors' price pages. Add `-- --write` to update the file. A weekly GitHub Actions job runs the check and proposes changes as a pull request. The MiMo page needs a browser, so a person checks it. Prices in your `router.json` always win.

## Models that route themselves

Some model names are not one model: a gateway takes the name and chooses the real model itself. List such names in `selfRouted` so that Router does not choose a second time:

```json
{
  "selfRouted": ["gateway-auto", "gateway-auto-*"]
}
```

A name matches exactly. A `*` at the end matches every name with that start, so `gateway-auto-*` covers `gateway-auto-quality` but not `gateway-auto`. A `[1m]` suffix is ignored.

While the session runs such a model:

- Routing is off. The model and effort go out as Claude Code set them, and no classifier, pin, keyword or stand-in applies.
- The band reads `routing off · model routes itself`, and `/router on` is refused.
- Subagents keep Claude Code's model.

Router does not save this as your choice. Choose another model with `/model`, then run `/router on`.

A subagent that Claude Code starts on a listed name keeps it, also when the session runs an ordinary model. A `models` entry cannot have a listed `id`, so no route selects such a model. A project file cannot set this key.

With the session on a gateway name, subagents and small requests can still use ordinary Claude IDs. If your gateway refuses those, set `CLAUDE_CODE_SUBAGENT_MODEL` and the `ANTHROPIC_DEFAULT_*_MODEL` variables.

## Cache behavior

`cache` controls cost estimates, and when [keep-warm pings](#keeping-the-cache-warm) go out: its mode, lifetimes, effort scope and write price decide them. It does not change the provider's cache.

| Key | Claude default | Other providers | Effect |
| --- | --- | --- | --- |
| `mode` | `explicit` | `automatic` | How Router prices cached input |
| `effortScope` | `auto` | `unknown` | Whether efforts share one cache |
| `writeMultiplier` | `5m`: 1.25, `1h`: 2 | `{}` | Cache write price, times `input` |
| `ttlMs` | `5m`: 300000, `1h`: 3600000 | `{}` | Cache lifetime |
| `warmMarginMs` | 30000 | 0 | Safety margin before the cache lifetime ends |
| `lookbackRequests` | 6 | `null` (no limit) | A cache counts as lost after more requests than this on other models. Claude finds an old entry only within about 20 blocks; GPT-6 through claude-proxy within about 10 tool steps. A cache switched to `automatic` or `explicit` has the limit of that mode unless you set one |
| `lifetimeMs` | 3600000 | 3600000 | How long an `automatic` cache lasts. It is a starting guess: Router corrects it from the replies it sees (below). `explicit` caches use `ttlMs` |

| `mode` | Estimate | Use it for |
| --- | --- | --- |
| `explicit` | Write multipliers and lifetimes. Needs `5m` and `1h` in both maps | Claude |
| `automatic` | A range from full hit to full miss, no write charge. A model that replied within its `lifetimeMs` and `lookbackRequests` reads its prompt at the cache price, weighted by how often its cache hit | Providers that cache on their own |
| `disabled` | All input at the `input` price | No cache discount |

| `effortScope` | Meaning |
| --- | --- |
| `auto` | Claude 5.5 models, Fable 5.1 and Fable 5.2 share one cache across efforts. Others do not |
| `shared` | All efforts of a model share one cache |
| `separate` | Each effort has its own cache |
| `unknown` | Router tracks efforts apart and does not claim the provider splits them |

With `auto`, every effort has its own cache on Amazon Bedrock, Google Cloud and Microsoft Foundry. The same applies with `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS`. A custom `ANTHROPIC_BASE_URL` does not change it. Router cannot detect a HIPAA configuration.

With the Claude defaults, Router treats a cache as warm for the lifetime it was written under, 5 minutes or 1 hour, less a 30-second margin. Later, it counts as unknown. Set `shared` only if the provider documents it:

```json
{ "cache": { "effortScope": "shared" } }
```

Router learns each `automatic` cache from the replies. For every model it keeps a small, fading count of the replies that read at least 80% of the previous prompt, by time since the model's last reply and by number of requests on other models in between. These counts, not only `lifetimeMs`, say how likely the next reply is to read the cache, so a host whose cache is shorter or longer than your setting shows within about twenty replies. A model with no counts follows its settings. The counts belong to the model id, not to an effort: a host's cache does not depend on how hard the model thinks. They are one record of at most 24 models in `$.store` (`cache:learned:v1`), shared by all sessions and kept when you delete history, because they describe the host and not your usage. Built-in defaults come from measured sessions: DeepSeek's own API 24 hours, Kimi's own API 5 minutes, any other host 1 hour, which most measured hosts keep. For a host behind a proxy, set `lifetimeMs` on the model; GLM-5.3-Flash on Valar lasted about 5 minutes, DeepSeek V4.1 Flash, Kimi K3.1 Pro fast and GLM-5.3-fast about an hour. When claude-proxy v0.7.0 or later marks the old boundary on a return (its return mark, main chain only), set `cache.lookbackRequests: null` for the Claude models in that profile, because returns then find the old entry.

A profile can mix providers, as behind one proxy. Give a model its own `cache` where its provider works differently from the rest. It takes the same keys, and a key you leave out keeps the profile's value:

```json
{ "models": { "deepseek": { "cache": { "mode": "automatic" } } } }
```

In a profile with Claude's `explicit` cache, a model with no `cache` of its own is priced as `automatic` when its ID names DeepSeek, GLM, Kimi, GPT, MiniMax, MiMo, Qwen, Gemini, Grok, Llama or Mistral. Set `cache` yourself to change that, for example Kimi's one-hour cache. An ID that names Claude, with a Bedrock or Vertex prefix too, or a custom ID that names none of these keeps the profile's cache, so set `cache` on such a model if its provider works differently.

Where the cache is not `explicit`, a reply whose `input_tokens` and `cache_creation_input_tokens` are equal and not zero counts as one miss. Synthetic reports its missed input twice this way. Anthropic reports a real write as separate tokens, so an `explicit` cache keeps both counters.

Two aliases of one model ID share a cache, so the first alias with a `cache` sets it for both.

[Cache and cost](architecture.md#cache-and-cost) has the estimate rules.

### Keeping the cache warm

A tool that runs longer than the cache lifetime (5 minutes or 1 hour, as Claude Code reports it) lets the cached context expire, so the next request writes it again. With `keepWarm: "on"`, the default, Router sends one `$.model.fork` a minute before the lifetime ends, and again each lifetime, while a tool of the main conversation runs.

The saving is partial. A fork does not carry the reply that called the tool and marks no cache on its last message, so it reads, and renews, only up to an earlier cache mark. That is about what the last request read from the cache. What that request added is sent again uncached, and the next request still writes it, along with the reply and the tool's result. In one live measurement the next request read 58,961 tokens and wrote 7,630 after a ping, against 12,159 and 54,298 without one.

| Question | Answer |
| --- | --- |
| What is sent | Your conversation as the last request sent it (system prompt, tools, messages), without the reply it got, plus one line that asks for a one-word reply without tools |
| To whom | The model and provider that answered that request, through Claude Code. Nothing goes to the classifier |
| What it costs | Each lifetime: a cache read of the earlier part, the rest at the input price, and the reply. The rest is often the larger share of the cost. On API billing you pay it; on a plan it counts against your limits, at a rate Router does not know |
| Where you see it | **Keep-warm** in the cost on the Now and Usage tabs and in `/router`, inside the total and apart from the replies; `ping` rows in `/router decisions` |
| Which tools | `Bash`, `PowerShell`, `Agent`, `Task`, `TaskOutput`, `Skill` and MCP tools, from the moment they are allowed to run |

A ping goes out only while everything this wait has spent, plus the next ping, stays under what writing the renewed part again would cost above reading it. Before the first ping of a wait, Router estimates that ping from the last request: what it read from the cache is the renewed part, what it wrote or sent uncached goes at the input price, and the reply is taken as 200 tokens. After a ping, its real read and cost are used.

No ping goes out when routing is off, the model is not a Claude 5 model with an `explicit` cache and an `output` price, or the last request read fewer than 20,000 tokens from the cache (as a first request often does). None goes out either when the efforts of a model do not share a cache, so that a fork would write the conversation again (Amazon Bedrock, Google Vertex AI, Microsoft Foundry, `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS`, or a `cache.effortScope` other than `shared` or `auto`), when the cache lifetime is 60 seconds or less, or when the cache already lapsed. The lifetime is the one the reply was made with.

Pinging stops until the next reply when a ping fails, has no price, reads under 20,000 tokens from the cache, or sends or writes more than it reads. After two such pings in a row it stops for the rest of the session. After a ping, Router's estimates count only the part it read as warm. Once the lifetime the rest had is over, [`cashCapUsd`](#accounts-and-fallback-chains) counts what writing the rest costs.

It does not ping while you are idle, during `AskUserQuestion` or `ExitPlanMode`, after a subagent's permission prompt until that subagent starts the tool it asked about (one from the list), sends its next request or ends, or while an MCP server waits for your answer to any of its questions. A permission prompt of the main conversation does not stop pings: its tool does not run yet, so they go on only while another tool does. An MCP tool that waits for you in another way, such as a sign-in in the browser, looks like any running tool. Subagents' own caches are not kept warm.

```json
{ "keepWarm": "off" }
```

## Routing engine

`routingEngine` selects what chooses the route. [Engines](routing.md#engines) compares them.

| Value | Uses |
| --- | --- |
| `table` | `routes`, `activities`, `policy` and `modes` |
| `shadow` | The same as `table`, with proposals from classic Auto, not the new Auto selection |
| `auto` | `models`, `policy`, `mode`, `autoPolicy` and `autoTuning`. It ignores `modes`. It reads `routes` and `activities` only to allow [a Fable or `max` pair you wrote](routing.md#what-router-never-picks-by-itself) |

For one project, run `/router engine auto`. You do not need to edit any file. Use `/router engine table` to go back. Keep valid `routes` in either case.

### Auto policy

**Advanced profiles only.** To use the same adaptive behavior across projects without a saved engine override, put these keys in your [profile](#files-and-precedence):

```json
{
  "routingEngine": "auto",
  "autoPolicy": "episode"
}
```

The [adaptive policy](auto-engine.md#episode-routing) includes [session startup and limits](auto-engine.md#session-routing). In Cost it excludes Claude Opus and Fable and caps Claude Sonnet and Haiku at xhigh. An incompatible override can stop a request. Use `/router off` for manual control.

An explicit profile `autoPolicy` always wins. To follow the pane's Auto choice, remove that key, reload the plugin and select Auto. Project files cannot set this key. Table and Shadow never serve an Auto policy.

**Compatibility.** A bare `"routingEngine": "auto"` in a file or an existing 1.43 selection means `classic`. The pane and command distinguish a new selection from an old one. The profile also accepts the released [effort-first](auto-engine.md#effort-first) override and the [goal-first](auto-engine.md#goal-first) and [session](auto-engine.md#session-routing) experiment controls. You do not need to choose between them. See [rollback](user-guide.md#upgrading-from-143).

### Auto presets

With `auto`, the classifier's tier becomes a **demand** from 0 to 3. `mode` selects how Auto meets it:

| | `cost` | `balanced` | `quality` |
| --- | --- | --- | --- |
| Required capability | Demand minus 0.5 | Demand | Demand plus 0.5 |
| Plan and credits both qualify | Plan | Plan, with two exceptions | Plan |
| Seeks more than required | No | No | Another 0.5, at demand 2 or above. At requirement 3, [one effort step](auto-engine.md#quality-at-the-top-of-the-scale) |
| Final choice with `classic` | Lowest estimate | Lowest estimate | Lowest estimate |

`balanced` prefers credits in two cases:

1. Demand is 2 or above, and a credits route beats the best plan route by 1 capability point.
2. Every plan account with an adequate route is [near its limit](#plan-accounts-near-their-limit). A toast tells you when this happens.

No mode is a spending limit. Requirements stay within 0 to 3. A tier pin sets the exact demand for one turn and skips the preferences, not the hard limits. If no route qualifies, Auto uses [the strongest rated route](auto-engine.md#demand-target-and-move), except that a [held model](auto-engine.md#a-held-model) can give way to a stronger unrated one.

`autoTuning` changes these numbers. It works only in the profile file:

| Key | Values | Default | Effect |
| --- | --- | --- | --- |
| `costDiscount` | 0, 0.5, 1 | 0.5 | How far below demand `cost` can go |
| `balancedCreditGap` | 0.5, 1, 1.5 | 1 | The gain that justifies credits. At 1.5, gain alone never does |
| `qualityHeadroom` | 0, 0.5 | 0.5 | Extra capability `quality` seeks. 0 also turns off its effort step |

```json
{
  "routingEngine": "auto",
  "mode": "balanced",
  "autoTuning": { "balancedCreditGap": 1.5 }
}
```

### Limit a model in Auto

`autoUse` limits a model per mode. Leave a mode out for normal use.

| Value | Effect |
| --- | --- |
| `never` | Auto does not use the model, even for a pin |
| `recovery` | Auto uses it only after repeated tool errors, until that hold ends |

```json
{ "models": { "opus": { "autoUse": { "cost": "never", "balanced": "recovery" } } } }
```

The limit applies to every alias of the same model. If it also excludes the session's model and no other route fits, the turn stops with `No eligible model: this routing mode excludes the requested model.` It does not limit subagents or turns with routing off.

### Tune by symptom

Run `/router decisions` first to see the reason. Change one value at a time. The defaults are not tuned on outcomes.

With `auto`:

| Symptom | Change | Risk |
| --- | --- | --- |
| `cost` picks routes below the demand | `costDiscount` to 0 | Higher cost |
| `balanced` uses credits for a small gain (`credit-gap`) | `balancedCreditGap` to 1.5 | Weaker routes on hard work. Plan pressure can still use credits |
| `quality` costs too much | `qualityHeadroom` to 0 | Less capability or effort on hard work |
| A model runs that you want to save | `autoUse` | Fewer candidates, or a stopped turn |

With any engine:

| Symptom | Change | Risk |
| --- | --- | --- |
| Stays on a strong model (`… cheaper, waiting`) | Lower `downgradeMass` | Hard work can move down |
| Waits too long on the same task (`… cheaper after a check`) | Lower `minDwellRequests` | More cache writes |
| Moves up on one unclear prompt | Raise `upgradeVotes` or `upgradeBase` | Hard work starts on a weak model |
| A credits model is blocked (`= cache cap`) | Raise `cashCapUsd` | A larger single cache write |
| Activity routes rarely apply | Lower `activityMass` | More wrong labels |
| The classifier often times out | Raise its `timeoutMs` | Turns can start later |

For `cost` and `quality` with `table` or `shadow`, change the field under `modes.<mode>.policy`. It overrides `policy`.

## Policy and modes

`policy` sets how much evidence a route change needs. With `table` and `shadow`, the active mode replaces some fields. An empty cell uses the default. [Modes](routing.md#modes) explains what each mode does to the routes.

| `policy` key | Default | `cost` | `quality` | Effect |
| --- | ---: | ---: | ---: | --- |
| `upgradeVotes` | 2 | 2 | 1 | Answers in a row before a move up |
| `upgradeBase` | 0.75 | 0.75 | 0.6 | Lowest support for a move up |
| `upgradeSlope` | 0.15 | | | Most that the switch cost raises that bar |
| `upgradePivotUsd` | 0.5 | | | Switch cost that applies half the slope |
| `jumpConfidence` | 0.95 | 0.98 | 0.9 | Support for a jump of two or more tiers without votes |
| `downgradeVotes` | 2 | 1 | 3 | Answers in a row before a move down |
| `downgradeMass` | 0.9 | 0.65 | 0.95 | Lowest support for a move down |
| `downgradeSlope` | 0.08 | | | Most that the switch cost raises that bar |
| `downgradePivotUsd` | 0.5 | | | Switch cost that applies half the slope |
| `downgradeHorizonTurns` | 5 | | | Turns in which a cheaper route must repay the switch |
| `minDwellRequests` | 8 | 4 | 16 | Requests after a model change before a cheaper route on the same task |
| `escalationHoldTurns` | 2 | 1 | 4 | Decisions that keep the route after repeated tool errors raise it |
| `continuationMass` | 0.7 | | | Probability that a prompt continues the running task |
| `activityMass` | 0.6 | | | Lowest probability for an activity or phase to apply |
| `reviewEveryRequests` | 4 | | | Requests between reviews inside a turn. 0 turns reviews off |
| `cashCapUsd` | 2 | | | Highest estimated cold cache write on a `credits` model |
| `returnRule` | `shadow` | | | `apply`, `shadow` or `off`: whether a switch counts the way back to a Claude model whose cache the lookback would lose |

Support is the classifier's total probability for the tiers in that direction. Before the first measured reply of a conversation, one vote is enough.

- Support, confidence and mass values are 0 to 1. Votes, `downgradeHorizonTurns` and `escalationHoldTurns` are whole numbers from 1.
- `reviewEveryRequests` and `minDwellRequests` are whole numbers from 0. A pivot must be above 0.
- `cashCapUsd` limits one estimated write. It does not limit output or session spend.
- `returnRule` is a word, not a number. A Claude cache is lost once more than six requests go to other models. With `apply`, leaving a warm Claude model adds the expected late rewrite to the switch cost, and a return on its last two warm requests is credited the same amount. The votes and the dwell still apply. `shadow` decides as `off` and records the move that `apply` would make; the default stays `shadow` because replay on synthetic episodes did not show a lower cost. Tier moves, route moves and activity moves are all recorded this way. The credit for a return only helps upgrades under the default `minDwellRequests` (8): a downgrade back needs more requests than the lookback of six, so it is out of the window before the dwell ends.

`modes` takes only `cost` and `quality`, and only a `policy` object in each:

```json
{
  "mode": "cost",
  "policy": { "cashCapUsd": 1 },
  "modes": { "cost": { "policy": { "downgradeVotes": 2 } } }
}
```

## Consultant

Set `consultant` in the profile's `router.json`. See [Consultant design](architecture.md#consultant) for what it sends and how it checks costs.

| Key | Default | Accepted values and effect |
| --- | --- | --- |
| `enabled` | `false` | Boolean. `true` allows consultations. |
| `when` | `["hard", "failure"]` | `"hard"`, `"failure"` or both, in an array without duplicates. See [what triggers a call](architecture.md#when-router-asks). |
| `model` | `null` | `null` uses the model Router would move to. A key in `models` selects an explicit adviser for upgrades; it must be stronger than the main model. |
| `effort` | `null` | `null` uses the effort Router would give the destination for that rating. Or use `low`, `medium`, `high`, `xhigh` or `max`, capped by the consultant model. |
| `switchWhen` | `"cost"` | `"cost"` compares recent advice costs with the extra cache cost of a move and return. `{ "count": N, "minutes": M }` uses a positive integer count and a positive duration in minutes. `"never"` removes only the frequency check. |
| `timeoutSeconds` | `120` | Time limit for the completion call, including headless use. A positive number of seconds, in whole milliseconds, up to 2,147,483,647 ms. |

The consultant compares the two models of a move by `strength`. The built-in models have it. A provider profile that declares its own models needs `strength` on each routed model: a move to or from a model without it never counts as a move to a stronger model, so the consultant skips it.

The pane saves overrides for the current directory, profile and provider. It does not rewrite the profile. `timeoutSeconds` is profile-only. Neither project file can set consultant keys. See the [user guide](user-guide.md#consultant) to change the pane controls.

## Activity routing

`activities` gives a tier another route for one kind of work. The activities are `code`, `debug`, `explore`, `plan`, `review`, `ops` and `docs`.

| Key | Default | Effect |
| --- | --- | --- |
| `activityRouting` | `on` | `off` skips the activity questions and uses `routes` for every turn |
| `activities.<activity>.<tier>` | [Default routes](routing.md#default-routes) | `model`, `effort` or both |

A field you leave out comes from the built-in override for that cell. If there is none, it comes from the tier's route:

```text
route(tier, activity) = { ...routes[tier], ...activities[activity][tier] }
```

This raises the built-in `code` override at `low` to Sonnet at `xhigh`, and adds one for `docs` at `medium`:

```json
{
  "activities": {
    "code": { "low": { "effort": "xhigh" } },
    "docs": { "medium": { "model": "sonnet" } }
  }
}
```

- `effort: null` keeps the session's effort.
- A cell in the profile file's own `activities` cannot be `null`. To cancel a built-in override, write the tier's own model and effort, or use a [project setting](#project-routing-settings) or a [setup](#setups).
- An override stays when you change the tier's route. If you move `routes.low` to Opus, `code` at `low` still runs Sonnet.

To switch it for one project, run `/router activities off`.

## Classifiers

The classifier reads the prompt and rates the work. `classifier` selects one entry of `classifiers`. Only the active entry receives text.

| `classifier` | Name | Text goes to | Request `model` | Plugin options | `timeoutMs` |
| --- | --- | --- | --- | --- | ---: |
| `jev` (default) | Jev | `api.typesafe.ai` | `jev-1.16.0` | `typesafe_api_key` | 1500 |
| `clef` | Clef 2 | `api.cloudflare.com` | `clef-2` | `cloudflare_api_token`, `cloudflare_account_id` | 3000 |
| `clef-flash` | Clef Flash | `api.cloudflare.com` | `clef-flash` | Same as `clef` | 3000 |
| `clef-omni` | Clef Omni | `api.cloudflare.com` | `clef-omni` | Same as `clef` | 3000 |
| `openai` | OpenAI | `api.openai.com` | `gpt-6-luna` | `openai_api_key` | 3000 |
| `valar-joey` | Valar Joey | `api.valarhq.ai` | `joey-1` | `valar_api_key` | 3000 |
| `valar-elephant` | Valar Elephant | `api.valarhq.ai` | `elephant-1` | `valar_api_key` | 3000 |
| `ollama` | Ollama | This machine | `qwen3.5:9b` | None | 5000 |

```json
{ "classifier": "clef-flash" }
```

**Credentials.** Run `/plugin configure router` to save a plugin option. If an option is empty, Router reads the environment variable with the same name in upper case, such as `TYPESAFE_API_KEY`. Then it reads `CLAUDE_PLUGIN_OPTION_<NAME>`, such as `CLAUDE_PLUGIN_OPTION_TYPESAFE_API_KEY`. Export variables before you start `claude`. Router ignores a classifier variable that project or local settings set in `env`, so a cloned repository cannot turn a classifier on or change its key; a saved plugin option still works there. Keys never go in `router.json`. Give a Cloudflare token Workers AI permission only.

**Text sent.** `context` limits it. Subagent tasks use the same length limit.

| `context` key | Default | Effect |
| --- | --- | --- |
| `recentTurns` | 6 | Earlier user and assistant messages sent with the prompt |
| `maxTextChars` | 1200 | Characters kept per text. The middle of a longer text is cut |
| `redactSecrets` | `true` | Masks secrets before sending ([below](#classifier-secret-redaction)) |
| `sendNamedFile` | `false` | Sends the start of a file your prompt names ([below](#send-a-named-file-to-the-classifier)) |

[Request flow](architecture.md#request-flow) shows when Router sends it. [Choose the classifier](user-guide.md#choose-the-classifier) has the pane steps.

### Change or add a classifier

| `classifiers.<id>` key | Effect |
| --- | --- |
| `label` | Name in the band and pane |
| `api` | `system-one` (default), `openai-decisions` or `ollama` |
| `endpoint` | `https` URL. Plain `http` only for `localhost`, `127.0.0.1` or `[::1]` |
| `model` | Model name in the request |
| `keyOption` | Plugin option sent as the bearer token, or `null` for no key |
| `timeoutMs` | Deadline in milliseconds. The turn continues without advice after it |

For a built-in id, write only what changes. A new id needs every key except `api`. This sends Jev requests through a company proxy:

```json
{
  "classifier": "jev-proxy",
  "classifiers": {
    "jev-proxy": {
      "label": "Jev",
      "endpoint": "https://jev-proxy.example.internal/v1/systemone",
      "model": "jev-1.16.0",
      "keyOption": "typesafe_api_key",
      "timeoutMs": 1500
    }
  }
}
```

- The endpoint receives your key and prompt text. Use only a service you trust.
- `keyOption` must be one of the five plugin options in the table above. Router cannot read another key or add headers.
- `{cloudflare_account_id}` in an endpoint is filled from the plugin option of that name.
- If you change the `clef` endpoint, set its `model` and `label` too.
- The policy thresholds can fit one classifier better than another.

To test a classifier, run `node scripts/probe-classifier.mjs [classifier]` from a checkout. It sends one real request, which can be billed. It reads `router.json`, and keys from the environment or `./.env`. If the answer does not parse, it prints part of the response, so check it before you share it.

### Classifier secret redaction

Router replaces text that looks like a secret with `[redacted]` before it sends text to any classifier, local ones included. The model that runs your turn still gets the original prompt.

| Masked | Pattern |
| --- | --- |
| Private keys | `-----BEGIN … PRIVATE KEY-----` blocks |
| Authorization headers | Everything after `Authorization:` on the line |
| Bearer tokens | `Bearer` and 16 or more characters |
| Assignments at the start of a line, also after `export`, `set` or `$env:` | Names that end in `token`, `secret`, `password`, `passwd`, `passphrase` or `credentials`, and key names: `API_KEY=`, `my_key=`, `apiKey:`, `api_keys=`, `SECRET_KEY_BASE=`, and lowercase names that end in `apikey`, `secretkey`, `privatekey` or `accesskey` |
| Short password names | `DB_PASS`, `db_pwd`, `dbPass`, `NPM_AUTH`, `_auth`, and a `pass` or `pwd` with a one-word value |
| Other places for a password | `.npmrc` `:_authToken=`, a JSON `"password": "…"` member, a kubeconfig's `client-key-data:` or `client-certificate-data:`, `;Password=` or `;AccountKey=` in a connection string, a netrc `machine` entry, `curl -u user:password`, `--password=`, `--token=`, `<password>…</password>` |
| Anthropic and OpenAI keys | `sk-ant-`, `sk-proj-`, `sk-svcacct-`, `sk-` |
| GitHub, GitLab and Slack tokens | `ghp_`, `gho_`, `ghr_`, `ghs_`, `ghu_`, `github_pat_`, `glpat-`, `xoxa-`, `xoxb-`, `xoxp-`, `xoxr-`, `xoxs-` |
| AWS and Google keys | `AKIA`, `ASIA`, `AIza` |
| Stripe and npm keys | `sk_live_`, `rk_live_`, `npm_` |
| JSON web tokens | `eyJ….eyJ….…` |
| Passwords in URLs | `scheme://user:password@host` |

**Redaction can miss a secret.** It does not catch other formats, other lowercase key names such as `signingkey=`, or an assignment in the middle of a line. Do not paste real secrets into a prompt.

To turn it off, set this in your profile. Project settings cannot change it:

```json
{ "context": { "redactSecrets": false } }
```

### Send a named file to the classifier

A prompt such as `read docs/plan.md and do it` says little about the task. With this setting on, the classifier also reads the start of that file, and for a longer file a digest of all of it. It does the same for a [`classify` subagent](#subagent-model-routing) whose task names a file.

```json
{ "context": { "sendNamedFile": true } }
```

It is off by default. Set it in your profile `router.json`, then run `/reload-plugins`. Project settings cannot turn it on: a local project file that names it is ignored with a warning. To turn it off, remove the line or set it to `false`.

| | |
| --- | --- |
| What is sent | The first 4,000 characters of one file, marked as file content, beside the prompt or task. Not the file's path, unless your prompt has it. For a longer file, also the digest below |
| To whom | The classifier you selected ([hosts](#classifiers)), and no one else |
| When | A prompt you type in the composer names a file, or the description or prompt of a `classify` subagent does. Claude writes a subagent's task, so Claude picks that file. Not for slash commands, hooks, notifications or other sessions. A review during a typed turn sends the same excerpt and digest again |

**The digest** is counted on your machine from the whole file, with no model call: its number of lines and characters, its open (`[ ]`) and done (`[x]`) checkboxes, and for a Markdown file (`.md`, `.markdown`, `.mdx`) the number of `#` headings and the first 20 of them, each cut to 80 characters. Lines in a Markdown code fence count as neither. It is always under 2,000 characters. Headings are text from the file.

**What names a file.** A word that ends in a common text, code or configuration extension, such as `.md`, `.txt`, `.json` or `.py`, or starts with `.env`. Put a path with a space in quotes or backticks. A mention such as `@docs/plan.md#L5-10` or `docs/plan.md:10-20` names the file. Router reads names from the whole prompt, before it clips the text. It takes the first of up to four names that exists, relative to the directory where you started Claude Code, and goes on to the next name only when a file is missing.

**What is refused.** Then nothing from any file is sent, neither excerpt nor digest, and the turn or subagent is classified as before:

| Reason in `/router decisions` | Meaning |
| --- | --- |
| `path` | Outside the project directory, or a [credential name](#credential-names) such as `.env`, `prod.env`, `*.pem`, `api_keys.txt` or `secrets.yaml` |
| `link` | A symlink, or reached through one |
| `content` | A binary file, or text that looks like a [secret](#classifier-secret-redaction) anywhere in the file |
| `too-large` | Over 128 KiB |
| `not-found`, `not-file`, `empty`, `changed`, `unreadable` | No regular, readable text file that stayed the same while Router read it |
| `timeout` | The read took over 500 ms, or half the classifier's deadline (for a subagent, at most 3 seconds). The read counts against that deadline, so nothing waits longer for it |
| `no-project` | You started Claude Code in your home or profile directory |
| `not-asked` | The classifier was busy or paused, or the network policy blocked the request |

**An unusual secret can get through.** Both checks match known patterns in names and text. A secret in another format, in a file with an ordinary name, is sent. Do not turn this on where your documents hold secrets.

The route and activity questions say what the digest is when one is sent. Check your classifier's input limit: Ollama gives a model 4,096 tokens by default on a machine with less than 24 GiB of video memory, and may not read all of a longer request. Set `OLLAMA_CONTEXT_LENGTH` higher there.

With the excerpt, Router also asks Jev, Clef, Valar and OpenAI whether the given context is enough to judge the task. The answer is recorded and never changes the route. Ollama is not asked.

The decision record keeps, for a turn's first choice, whether an excerpt was sent, its length, the digest's length, a refusal reason and that answer. It never keeps the file's text or path. A review's answer to the question is not recorded. A subagent has no decision row: the band says what went out when you view that agent, if the band is wide enough, and the answer to the question is not recorded.

#### Credential names

Neither the excerpt nor the consultant reads a file with one of these names, in any letter case:

| Kind | Names |
| --- | --- |
| Environment files | `.env*`, `*.env`, `*.env.*`, `env.local`, `env.prod`, `env.production`, `env.staging`, `env.development` |
| Directories | `.git`, `.ssh`, `.aws`, `.gnupg`, `.kube` |
| Tool settings | `.npmrc`, `.yarnrc`, `.yarnrc.yml`, `.pypirc`, `.netrc`, `.pgpass`, `.htpasswd`, `htpasswd`, `.boto`, `.s3cfg`, `.my.cnf`, `.terraformrc`, `.docker/config.json`, `auth.json`, `service-account*.json`, any name that contains `kubeconfig` |
| Keys and state | `*.pem`, `*.key`, `*.pfx`, `*.p12`, `*.p8`, `*.ppk`, `*.ovpn`, `*.jks`, `*.keystore`, `*.kdbx`, `id_rsa`, `id_dsa`, `id_ecdsa`, `id_ed25519`, `*.tfstate*`, `*.tfvars*` |
| Words in a name | `credential`, `secret`, `password`, `token`, `private key`, `api key` and `access key`, also in the plural, set off by `.`, `_` or `-` |

In a `.md`, `.markdown`, `.mdx`, `.rst`, `.adoc` or `.org` document, a word refuses the file only when the name ends with it: `api-keys.md` is refused, `password-reset-flow.md` is read and its content checked.

With the setting on or off, [an unread document is not `micro`](routing.md#modes). That includes a document named by a slash command, whose file is never sent.

### OpenAI

`openai` calls the Decisions API, `POST /v1/decisions`. Save the key as `openai_api_key`. Router does not reuse a key from another tool.

### Valar

`valar-joey` and `valar-elephant` call the [Valar Decisions API](https://docs.valarhq.ai/api-reference/decisions-api/create-a-decision). One key with Decisions access, saved as `valar_api_key`, serves both. Router does not read ValarCode logins or proxy credentials.

### Ollama

`ollama` needs no key, and the text stays on this machine. `model` can be any tag you have pulled:

```json
{
  "classifier": "ollama",
  "classifiers": { "ollama": { "model": "qwen3.5:9b" } }
}
```

- Router asks for the activity in a second request, only if 300 ms or more of the deadline remain. If that request fails, the running activity stays.
- Ollama gives no phase and does not say whether a prompt continues the task.
- Each request turns thinking off. A model that rejects this setting gives no advice.
- If the first request after a model unloads is slow, raise `timeoutMs`.

[Use Ollama](user-guide.md#use-ollama) has the setup steps.

## Subagent routing

Router can choose the model of each subagent once, when it starts. It does not change the effort, and it never changes the model later.

| Key | Default | Effect |
| --- | --- | --- |
| `subagentRouting` | `on` | `off` keeps Claude Code's model for every subagent |
| `subagents.types` | See below | Rule per agent type: an alias, `classify`, or `null` to never route it |
| `subagents.light` | `haiku` | Model for exploration and `micro` tasks |
| `subagents.standard` | `sonnet` | Model for other tasks |
| `subagents.heavy` | `opus` | Model for clearly hard tasks |
| `subagents.heavyMass` | 0.8 | Probability of `high` that selects `heavy` |

The default `types` are `"Explore": "haiku"`, and `classify` for `Plan`, `general-purpose` and `workflow-subagent`. Your entries add to them:

```json
{
  "subagents": {
    "types": { "Plan": "opus", "workflow-subagent": null },
    "heavyMass": 0.9
  }
}
```

A key without a colon matches only Claude Code's built-in agent of that name. `plugin:name` matches that plugin's agent. In a profile without a preset, set `light`, `standard` and `heavy` before you turn this on.

**Which agents are routed.** The first row that matches decides:

| The agent | Result |
| --- | --- |
| Is a fork | Keeps its model |
| Is a workflow agent with its own `model` | Keeps its model |
| Is a workflow agent without one | Follows `types["workflow-subagent"]` |
| Was started with a `model` in the Agent call | Keeps its model |
| Is a teammate | Keeps its model |
| Has a type listed in `types` | Follows that rule, even if its file names a model |
| Is another built-in agent | Keeps its model |
| Has no definition file that Router can find and read | Keeps its model |
| Has no `model`, `model: inherit` or `modelRouting: auto` in its file | `classify` |
| Names a model in its file | Keeps its model |

A resumed subagent keeps the model of its first start.

Router looks for definition files in `.claude/agents`, then in `agents` in the profile directory. For a plugin agent, it reads `agents` in the plugin's install path.

To let Router choose for an agent that names a model, add `modelRouting: auto` to its file. Claude Code ignores the key:

```yaml
---
name: runner
model: haiku # without Router
modelRouting: auto
---
```

**How `classify` works.** Router sends the task's description and prompt to the active classifier, without history or tool results. With [`context.sendNamedFile`](#send-a-named-file-to-the-classifier) on, it also sends the start and digest of a file the task names. The start waits for the classifier's `timeoutMs`, but at most 3 seconds. The agent keeps Claude Code's model if:

- the classifier gives no answer
- `availableModels` does not allow the chosen model
- the chosen model is held out after a failure
- routing is off for the session

An agent on a [model that routes itself](#models-that-route-themselves) also keeps it.

## Accounts and fallback chains

When a model fails, Router [holds it out](user-guide.md#when-a-model-fails) and another model takes the turn. These settings choose that model and group models that share a quota.

| Key | Default | Effect |
| --- | --- | --- |
| `fallbacks.<alias>` | None | Ordered list of stand-ins, as `alias` or `alias@effort` |
| `models.<alias>.account` | `plan` for `plan` models, else the alias | Models on one account are held together when its quota is used up |
| `accounts.<name>.reset` | None | `{ monthly, tz }`: the day (1 to 28) and IANA time zone of a monthly spend limit reset |
| `models.<alias>.requiresOwnHistory` | `false` | Router never moves the conversation between this model and another |

This adds GLM to the Anthropic profile as a stand-in:

```json
{
  "fallbacks": {
    "opus": ["glm@max", "sonnet"],
    "sonnet": ["glm@high"]
  },
  "models": {
    "glm": {
      "id": "glm-5.4[1m]",
      "input": 1.4,
      "output": 4.4,
      "cacheRead": 0.26,
      "cache": { "mode": "automatic" },
      "contextWindow": 1000000,
      "billing": "credits",
      "efforts": ["low", "high", "max"],
      "account": "zai"
    }
  },
  "accounts": {
    "zai": { "reset": { "monthly": 1, "tz": "UTC" } }
  }
}
```

Your endpoint must serve both models, for example [through model-proxy](providers.md#mix-anthropic-and-deepseek-with-model-proxy).

- Router takes the first target that is allowed, not held, and fits the context and images. It does not follow the target's own list. If no target fits, the nearest tier on another model runs.
- `cashCapUsd` applies to a stand-in too, on a pinned or keyword turn as well: Router first looks for one whose first cache write is under the cap. If every stand-in is over it, Router takes the first of them, because the turn would fail otherwise, and `/router decisions` shows `over cashCapUsd` with the cost.
- A target without `@effort` uses the source's effort, or the nearest lower one the target supports. It does not take a GLM, Kimi, DeepSeek or MiniMax `max` onto another family: that target runs its highest level below `max`. Write `alias@max` to get `max`. A target does not need to be in `routes`.
- `auto` and subagents do not use `fallbacks`.
- Without `reset`, a spend-limit hold ends after 24 hours. With it, the hold ends at midnight in `tz` on that day. [Router tries the account earlier](user-guide.md#when-a-model-fails) in both cases.

A chain is invalid if a target is not in `models`, repeats, is the source itself, or has an unsupported effort. It also cannot mix a `requiresOwnHistory` model with another one. A `credits` model cannot use the account `plan`. An account name has up to 64 letters, digits, dots, dashes and underscores, and starts with a letter or digit.

The pane shows chains and holds but does not edit them.

### Plan accounts near their limit

A plan account is near its limit when a usage window is at 85% or more. In every mode, Auto then prefers an adequate `plan` route on another account. When none is left, `balanced` uses credits.

Such a move waits for `minDwellRequests` like any cheaper move. An account at 100% of a window that does not regenerate is full, and leaving it does not wait. The checkpoint on the same task, holds, pins and `cashCapUsd` still apply. The checkpoint has [one exception](routing.md#changes-during-a-task), for a cheaper route on an expired cache.

- Claude: Claude Code's 5-hour and 7-day windows count for the default account `plan`, while every `plan` model on it is a `claude-` model. With Claude models only, every `plan` model must be on it.
- Other accounts: Router reads Codex and Synthetic usage from [claude-proxy](providers.md#plan-usage-from-claude-proxy) v0.10.0 or later, on Claude Code 2.1.333 or later. Give those models their own `account`. The pane and `/router` show one row for each, with the used share, the reset and the age of the reading.

A reading with a reset time counts until that time. One without it, such as Synthetic's weekly budget, counts for 15 minutes. An unknown or old reading is neither pressure nor zero use. Router places no hold before a failure.

## Convert an older file

If Router says `router.json needs migration`, the file has v0.8 gateway keys or a 1.1 `jev` section. With Node.js 22 or later, run the script from the installed plugin:

```sh
node ~/.claude/plugins/cache/alexei-led-claude-router/router/<version>/scripts/migrate-config.mjs ~/.claude/router.json
```

It saves a backup beside the file (`.v0.8.backup` or `.v1.1.backup`), moves the settings to their current keys and removes the gateway keys. It stops without writing if a setting is invalid, a backup exists or the file is a symlink.

It does not change Claude Code's `settings.json`. If v0.8 gateway settings remain there, `/router` lists the entries to remove.
