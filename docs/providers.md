# Providers

Claude Router sends each turn to the endpoint that Claude Code already uses. A provider name selects which JSON profile the router reads. The profile holds models, routes and prices. It holds no endpoint and no credential.

This guide assumes Claude Code already works with your provider.

## Which setup do I need

| Your setup | What to do | Where |
| --- | --- | --- |
| Anthropic only | Nothing. The default profile needs no file. | [Install in the README](../README.md) |
| One other provider | Pick a built-in name or write a custom profile. | [Select a provider](#select-a-provider) |
| Several providers in one session | Run the router with `claude-proxy`. | [Mix Anthropic and DeepSeek](#mix-anthropic-and-deepseek-with-model-proxy) |
| Your own gateway or local models | Write a custom profile. | [Add another provider](#add-another-provider) |

Setting a provider name does not change Claude Code's endpoint, credentials or billing. The router does not detect providers from URLs. It does not switch endpoints between turns.

## Select a provider

Create the profile file once, in your Claude Code configuration directory: `CLAUDE_CONFIG_DIR` when it is set, else `~/.claude` (when `HOME` is empty or unset, `~` means `USERPROFILE`, as on Windows). Router finds no profile when `CLAUDE_CONFIG_DIR` is set but empty, or when it is unset and there is no home directory. This command creates the file only where Router reads it, and keeps a file that exists:

```sh
if [ -n "${CLAUDE_CONFIG_DIR+set}" ]; then d=$CLAUDE_CONFIG_DIR; else d=${HOME:-$USERPROFILE}; d=${d:+$d/.claude}; fi
if [ -z "$d" ]; then echo 'Router finds no profile: set CLAUDE_CONFIG_DIR or HOME' >&2
else f="$d/deepseek-router.json"; [ -e "$f" ] || echo '{}' > "$f"; fi
```

A file that holds only `{}` selects the built-in defaults. Add only the settings you want to change. Then start Claude Code with the name:

```sh
CLAUDE_ROUTER_PROVIDER=deepseek claude --model 'deepseek-flash[1m]'
```

| Provider name | File | `--model` to launch with |
| --- | --- | --- |
| Unset, empty or `anthropic` | `router.json` (optional) | A Claude model on a route |
| `deepseek` | `deepseek-router.json` | `deepseek-flash[1m]` |
| `zai` | `zai-router.json` | `glm-5.3-flash[1m]` |
| `minimax` | `minimax-router.json` | `MiniMax-M4[1m]` |
| `mimo` | `mimo-router.json` | `mimo-v2.6-flash[1m]` |
| `kimi` | `kimi-router.json` | `kimi-k3.1-pro[1m]` |
| `model-proxy` | `model-proxy-router.json` | See [the mix](#mix-anthropic-and-deepseek-with-model-proxy) |
| Any other name | `<name>-router.json` | See [Add another provider](#add-another-provider) |

There is no `--provider` flag. To set the name for one launch, use `claude --settings '{"env":{"CLAUDE_ROUTER_PROVIDER":"deepseek"}}'`.

A name starts with a lowercase letter. It has lowercase letters, digits and hyphens, up to 64 characters.

File rules:

- A non-Anthropic profile needs its file. Without it, routing is unavailable and Claude Code's model stays.
- A file that does not validate has the same result. The router never falls back to `router.json`.
- A typo in the name selects another file name. It does not select the default profile.
- Profiles are independent. Classifier, policy and route settings in `router.json` do not carry over.
- The name is fixed for the session. Change it with a new session.
- Project and local settings cannot set `CLAUDE_ROUTER_PROVIDER`, `CLAUDE_CONFIG_DIR` or `HOME`.
- `.claude/<provider>-router.local.json` applies to that provider in that directory. See [Project routing settings](configuration.md#project-routing-settings).

The classifier is a separate choice. Running Ollama as your coding model does not select it as the classifier. See [Use Ollama](user-guide.md#use-ollama).

## Built-in defaults

Every built-in profile starts at tier `low`. Each cell is `model alias · effort`. A `[1m]` suffix is a Claude Code context hint, not another model.

| Profile | `micro` | `low` | `medium` | `high` | Subagents: light, standard, heavy |
| --- | --- | --- | --- | --- | --- |
| Anthropic | haiku · medium | haiku · high | opus · medium | opus · xhigh | haiku, sonnet, opus |
| DeepSeek | flash · low | flash · high | flash · high | flash · max | flash, flash, flash |
| z.ai | flash · low | flash · high | glm · high | glm · max | flash, glm, glm |
| MiniMax | flash · low | flash · medium | flash · high | flash · max | flash, flash, flash |
| MiMo | flash · none | flash · none | pro · none | pro · none | flash, pro, pro |
| Kimi | k3 · low | k3 · high | k3 · high | k3 · max | k3, k3, k3 |

`none` means no routed effort. It does not turn thinking off. MiMo lists `efforts: []` because its endpoint documents no effort levels.

With activity routing on, these cells replace the base route. Other cells keep it.

| Profile | Activities | Tier | Route |
| --- | --- | --- | --- |
| Anthropic | `code`, `debug`, `plan`, `review` | `low` | sonnet · high |
| Anthropic | `ops` | `medium` | haiku · high |
| DeepSeek, MiniMax | `code`, `debug`, `plan`, `review` | `medium` | flash · max |
| Kimi | `code`, `debug`, `plan`, `review` | `medium` | k3 · max |
| z.ai | `code`, `debug`, `plan`, `review` | `medium` | glm · max |
| z.ai | `ops`, `explore`, `docs` | `medium` | flash · high |
| z.ai | `ops`, `explore`, `docs` | `high` | flash · max |
| MiMo | `ops`, `explore`, `docs` | `medium` | flash · none |

Subagents get a model at spawn, not a routed effort. See [Subagent routing](configuration.md#subagent-routing).

These routes are starting policies. They are not measured quality or savings. See [Provider checks](evaluation.md#provider-checks) and, for ratings, [Model evidence](evidence.md).

### Model IDs

| Profile | Alias | Model ID | Efforts |
| --- | --- | --- | --- |
| Anthropic | `haiku` | `claude-haiku-5-5` | low, medium, high, xhigh, max |
| Anthropic | `sonnet` | `claude-sonnet-5-6` | low, medium, high, xhigh, max |
| Anthropic | `opus` | `claude-opus-5-6` | low, medium, high, xhigh, max |
| Anthropic | `fable` | `claude-fable-5-2` | low, medium, high, xhigh, max |
| DeepSeek | `flash` | `deepseek-flash[1m]` | low, high, max |
| z.ai | `flash` | `glm-5.3-flash[1m]` | low, high, max |
| z.ai | `glm` | `glm-5.4[1m]` | low, high, max |
| MiniMax | `flash` | `MiniMax-M4[1m]` | low, medium, high, max |
| MiMo | `flash` | `mimo-v2.6-flash[1m]` | none |
| MiMo | `pro` | `mimo-v2.6-pro[1m]` | none |
| Kimi | `k3` | `kimi-k3.1-pro[1m]` | low, high, max |

No default route runs `fable`. MiniMax omits `xhigh` because some Claude Code builds send it as `high`. Use `max` for the deepest setting.

Claude Code's model-slot variables do not change these IDs. To use other models, set their IDs and prices in the profile file. For prices and cache settings, see [Models and prices](configuration.md#models-and-prices) and [Cache behavior](configuration.md#cache-behavior).

A fixed `CLAUDE_CODE_EFFORT_LEVEL` overrides the router's efforts. Remove it to use them.

### Provider caches

The non-Anthropic profiles price input as a range from full cache hit to full miss. Two providers need care:

- [DeepSeek](https://api-docs.deepseek.com/guides/kv_cache) caches on its own and ignores explicit cache controls.
- [Synthetic](https://synthetic.new) repeats a reply's missed input in its cache-write counter (`api.synthetic.new/anthropic` does, and claude-proxy passes it on unchanged). Router counts that miss once ([Cache behavior](configuration.md#cache-behavior)).
- Kimi's default cache writes cost the normal input price. A client that selects one-hour caching pays twice that price. To include it in estimates, use `cache.mode: "explicit"` with your own multipliers and lifetimes ([Cache behavior](configuration.md#cache-behavior)).

### Kimi history

The Kimi preset sets `requiresOwnHistory: true` on `k3`. Its thinking blocks and signatures work only for the model that wrote them. The router therefore:

- never moves a conversation into or out of `k3` from another model, in any engine
- rejects a `fallbacks` chain that holds `k3` together with another model

Start a fresh conversation when you move to Kimi. Do not resume another model's history there.

Other chains have the same risk. Claude Code resends the history to the stand-in model. The router allows a chain from Anthropic to GLM or DeepSeek because you choose it. How each provider handles foreign thinking history is not verified. Set `requiresOwnHistory` on any model that needs it. See [Accounts and fallback chains](configuration.md#accounts-and-fallback-chains).

## New provider modes

Routing modes (`cost`, `balanced`, `quality`) move a tier's route one step. The tables show the route each mode picks for MiniMax, MiMo and Kimi, before vote, context, failure, dwell and cache-cost guards. `base/uncertain` is the tier's base route. A pin skips modes and activities. See [Modes](routing.md#modes).

Regenerate the tables with `node scripts/provider-matrix.mjs`.

<details>
<summary>Mode tables for MiniMax, MiMo and Kimi</summary>

<!-- provider-matrix:start -->
**minimax**

| Tier | Activities | cost | balanced | quality |
| --- | --- | --- | --- | --- |
| micro | base/uncertain, code, debug, explore, plan, review, ops, docs | flash · low | flash · low | flash · low |
| low | base/uncertain, code, debug, explore, plan, review, ops, docs | flash · low | flash · medium | flash · high |
| medium | base/uncertain, explore, ops, docs | flash · medium | flash · high | flash · max |
| medium | code, debug, plan, review | flash · high | flash · max | flash · max |
| high | base/uncertain, code, debug, explore, plan, review, ops, docs | flash · high | flash · max | flash · max |

**mimo**

| Tier | Activities | cost | balanced | quality |
| --- | --- | --- | --- | --- |
| micro | base/uncertain, code, debug, explore, plan, review, ops, docs | flash · no routed effort | flash · no routed effort | flash · no routed effort |
| low | base/uncertain, code, debug, plan, review | flash · no routed effort | flash · no routed effort | pro · no routed effort |
| low | explore, ops, docs | flash · no routed effort | flash · no routed effort | flash · no routed effort |
| medium | base/uncertain, code, debug, plan, review | flash · no routed effort | pro · no routed effort | pro · no routed effort |
| medium | explore, ops, docs | flash · no routed effort | flash · no routed effort | pro · no routed effort |
| high | base/uncertain, code, debug, explore, plan, review, ops, docs | pro · no routed effort | pro · no routed effort | pro · no routed effort |

**kimi**

| Tier | Activities | cost | balanced | quality |
| --- | --- | --- | --- | --- |
| micro | base/uncertain, code, debug, explore, plan, review, ops, docs | k3 · low | k3 · low | k3 · low |
| low | base/uncertain, code, debug, explore, plan, review, ops, docs | k3 · low | k3 · high | k3 · max |
| medium | base/uncertain, explore, ops, docs | k3 · low | k3 · high | k3 · max |
| medium | code, debug, plan, review | k3 · high | k3 · max | k3 · max |
| high | base/uncertain, code, debug, explore, plan, review, ops, docs | k3 · high | k3 · max | k3 · max |
<!-- provider-matrix:end -->

</details>

These are starting policies, not an optimal matrix. Kimi never promotes a session into another model.

## Mix Anthropic and DeepSeek with model-proxy

One Claude Code session can send turns to two providers. Two programs share the work. The router picks the model and effort for each turn from the `model-proxy` profile. [claude-proxy](https://github.com/alexei-led/claude-proxy) runs on your machine. It sends each model ID to its provider with that provider's own credential.

```mermaid
flowchart LR
  A[Claude Code<br/>router picks model] --> B[claude-proxy<br/>on your machine]
  B -->|claude-* IDs<br/>your Claude login| C[Anthropic]
  B -->|deepseek-* IDs<br/>key from a file| D[DeepSeek]
  classDef core fill:#ecfdf5,stroke:#059669,color:#064e3b
  classDef ext fill:#eef2ff,stroke:#6366f1,color:#1e1b4b
  class A core
  class B,C,D ext
```

The proxy forwards your Claude Code login to Anthropic only. Other upstreams use a key the proxy reads from a file.

Limits:

- Providers must speak the native Anthropic API. The proxy converts no OpenAI API.
- Every provider on a route receives the full request and history. Approve each destination first.
- Compatibility is [verified for specific client and model pairs](https://github.com/alexei-led/claude-proxy/blob/main/docs/verification.md). OAuth refresh and billing are not verified. Start with a fresh, non-sensitive conversation.

`model-proxy` is an execution profile. It adds no classifier or engine.

### 1. Install claude-proxy

```sh
brew install alexei-led/tap/claude-proxy
claude-proxy --version
```

Release binaries and source builds are in the [proxy's guide](https://github.com/alexei-led/claude-proxy/blob/main/docs/integration.md). The minimum proxy version is unconfirmed: install the latest release.

### 2. Configure the proxy

Save this as `~/.config/claude-proxy/personal.json`:

```json
{
  "version": 1,
  "profile": "personal",
  "listen": "127.0.0.1:43171",
  "access_token_file": "secrets/local-access.key",
  "upstreams": {
    "anthropic": {
      "messages_url": "https://api.anthropic.com/v1/messages",
      "count_tokens_url": "https://api.anthropic.com/v1/messages/count_tokens",
      "auth": { "mode": "oauth_passthrough" }
    },
    "deepseek": {
      "messages_url": "https://api.deepseek.com/anthropic/v1/messages",
      "auth": { "mode": "bearer", "key_file": "secrets/deepseek.key" },
      "retry": { "max_attempts": 3 }
    }
  },
  "models": {
    "claude-opus-5-6": { "upstream": "anthropic" },
    "claude-sonnet-5-6": { "upstream": "anthropic" },
    "claude-haiku-5-5": { "upstream": "anthropic" },
    "claude-sonnet-5": { "upstream": "anthropic" },
    "deepseek-flash": { "upstream": "deepseek" }
  },
  "runtime": { "idle_timeout": "5m", "max_inflight": 32 }
}
```

Create the local access token, add your DeepSeek key, and check the file:

```sh
cd ~/.config/claude-proxy
(umask 077; mkdir -p secrets; set -C; openssl rand -hex 32 > secrets/local-access.key)
# Save the DeepSeek key to secrets/deepseek.key with your editor, then:
chmod 600 secrets/deepseek.key
claude-proxy --config personal.json --check
```

Secret files are regular files that you own, with mode `0600` or `0400`. The [proxy configuration reference](https://github.com/alexei-led/claude-proxy/blob/main/docs/configuration.md) lists every field.

### 3. Save the router profile

Save this as `model-proxy-router.json` in your Claude Code configuration directory. It holds no endpoint and no credential.

```json
{
  "models": {
    "deepseek": {
      "id": "deepseek-flash[1m]",
      "input": 0.3,
      "output": 1.2,
      "cacheRead": 0.006,
      "cache": {
        "mode": "automatic"
      },
      "contextWindow": 1000000,
      "billing": "credits",
      "efforts": [
        "low",
        "high",
        "max"
      ],
      "strength": 3,
      "imageInput": true
    },
    "claude": {
      "id": "claude-opus-5-6",
      "input": 4,
      "output": 20,
      "cacheRead": 0.2,
      "contextWindow": 1000000,
      "billing": "plan",
      "efforts": [
        "low",
        "medium",
        "high",
        "xhigh",
        "max"
      ],
      "strength": 4
    }
  },
  "routes": {
    "micro": {
      "model": "deepseek",
      "effort": "low"
    },
    "low": {
      "model": "deepseek",
      "effort": "low"
    },
    "medium": {
      "model": "deepseek",
      "effort": "high"
    },
    "high": {
      "model": "claude",
      "effort": "xhigh"
    }
  },
  "activityRouting": "off",
  "subagentRouting": "off",
  "cache": {
    "mode": "explicit",
    "effortScope": "auto",
    "writeMultiplier": {
      "5m": 1.25,
      "1h": 2
    },
    "ttlMs": {
      "5m": 300000,
      "1h": 3600000
    },
    "warmMarginMs": 30000
  }
}
```

Low tiers use DeepSeek at low effort, medium uses high effort, and high uses Opus at xhigh. These are starting routes, not quality rankings.

- Prices are API list-price estimates, not subscription charges. DeepSeek values are peak prices. The `offPeak` rule in [`lib/prices.mjs`](../lib/prices.mjs) prices its off-peak hours at half.
- Activity routing and subagent routing are off.
- The `cache` block prices Claude's cache. DeepSeek caches on its own and charges nothing extra for a write, so the `deepseek` model sets `"mode": "automatic"`. Do the same for every model that is not Claude. This needs Router 1.41 or later. See [Cache behavior](configuration.md#cache-behavior).
- Launch on Opus to see what routing saves. Router shows no saving against a model with an automatic cache, because it cannot know which of that model's cache reads would have hit.
- The default classifier is Jev. It needs its plugin credential. See [Classifiers](configuration.md#classifiers) to choose another.

### 4. Start the session

`claude-proxy run` starts the proxy if none runs for this file. Then it starts Claude Code connected to it:

```sh
CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1 ENABLE_TOOL_SEARCH=false \
  claude-proxy run --config ~/.config/claude-proxy/personal.json -- claude --model 'deepseek-flash[1m]'
```

`run` sets the proxy URL, a local access header and `CLAUDE_ROUTER_PROVIDER=model-proxy` for that Claude Code process only. Your login and settings do not change. It removes `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` from that process. It refuses to start beside another base URL, a cloud backend flag or `CLAUDE_CODE_OAUTH_TOKEN`.

Sessions share one proxy. It exits after the idle timeout when the last session ends. `claude-proxy status` and `claude-proxy stop` take the same `--config`.

Any turn can reach DeepSeek, so set both variables:

| Variable | Why |
| --- | --- |
| `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1` | Drops beta request fields that third-party endpoints reject. Opus turns lose them too. |
| `ENABLE_TOOL_SEARCH=false` | Tool search sends `tool_definition` blocks. DeepSeek answers `422 unknown variant`. |

Leave `CLAUDE_CODE_ATTRIBUTION_HEADER` at its default. With `0`, Anthropic answered auto mode's permission checks with `429` on a plan login (seen once in November 2026, cause not isolated).

To run the proxy in its own terminal, start `claude-proxy --config personal.json` there. Then use `claude-proxy connect` in place of `run`.

### 5. Match the proxy catalog to the router

The proxy answers `404` for a model ID it does not list. Claude Code then shows `There's an issue with the selected model`. List every ID the session can ask for:

- every model on a route, activity, subagent or fallback in the router profile
- the `--model` you launch with, and any `fallbackModel` in your settings
- the models Claude Code calls itself: `claude-haiku-5-5` for background tasks, and `claude-sonnet-5`, which auto mode's classifier used in November 2026

`claude-sonnet-5` belongs in the proxy catalog only, not on a router route. Write each ID without `[1m]`. The suffix stays in the router profile and in `--model`.

For a second router profile over the same account, set `"router_provider": "model-proxy-<name>"` in another proxy file with its own port. That session reads `model-proxy-<name>-router.json`.

### 6. Choose the launch model

The `--model` you launch with serves the turns that routing does not choose. Usage compares routed replies against it. See [Compare routing with no routing](user-guide.md#compare-routing-with-no-routing).

| Launch model | Routing starts | Usage compares with |
| --- | --- | --- |
| `deepseek-flash[1m]` | At `low`, on DeepSeek | Nothing for Opus turns: DeepSeek's cache hits are unknown. |
| `claude-opus-5-6` | At `high`, on Opus, until the classifier supports a cheaper tier | Opus. DeepSeek turns show as cheaper. |

With the `table` or `shadow` engine, launch on a model that a route runs. On any other model a fresh session starts with routing off. The `auto` engine starts on for any model in `models`. To launch on Sonnet, add it to `models`, put it on a route, and list it in the proxy file.

Open `/router`. Check the selected file, the classifier and the routing state before you work.

### Troubleshooting the mix

| What you see | Cause and fix |
| --- | --- |
| `There's an issue with the selected model`, or turns move to a fallback | The ID is missing from the proxy `models`. Add the bare ID and start a new session. `/router holds` shows a held model. `/router release` frees it. |
| `422 unknown variant 'tool_definition'` | Start with `ENABLE_TOOL_SEARCH=false`. |
| A provider answers with another model | Some providers serve an unlisted ID with a different model. Use IDs from the provider's own list. |

### Plan usage from claude-proxy

claude-proxy v0.10.0 or later reports the plan usage of its Codex and Synthetic accounts at `GET /_proxy/quota`. Router reads it on Claude Code 2.1.333 or later, when the engine is `shadow` or `auto`, the profile has a `plan` model on an [account](configuration.md#accounts-and-fallback-chains) other than Claude's, and `ANTHROPIC_BASE_URL` is plain `http` on a loopback host. `claude-proxy run` and `connect` set that address and the access token, so there is nothing to configure. Router matches the proxy's model IDs to yours, without a `[1m]` suffix.

A turn never waits for the read: it uses the last reading, at most one read per minute. With an older proxy the rows show `unknown`. See [what Auto does with it](configuration.md#plan-accounts-near-their-limit).

## Add another provider

No code change or registration is needed. Choose a name, create its file, and set `CLAUDE_ROUTER_PROVIDER` to the name. This works for OpenRouter, Ollama, a Codex-backed gateway, or any endpoint that Claude Code already reaches.

A custom profile cannot be `{}`. It needs all four routes and a full entry for each model they use. It starts with subagent routing off and automatic cache accounting.

### Example: two local models

Save this as `ollama-router.json`. Replace the two placeholder IDs with models on your server. Set each context window to that model's limit.

The example assumes local models with no token charge and no effort control. The zero prices and 32K windows are example values, not defaults.

```json
{
  "models": {
    "fast": {
      "id": "your-fast-model",
      "input": 0,
      "output": 0,
      "cacheRead": 0,
      "contextWindow": 32768,
      "billing": "plan",
      "efforts": [],
      "strength": 1,
      "imageInput": false
    },
    "strong": {
      "id": "your-strong-model",
      "input": 0,
      "output": 0,
      "cacheRead": 0,
      "contextWindow": 32768,
      "billing": "plan",
      "efforts": [],
      "strength": 2,
      "imageInput": false
    }
  },
  "routes": {
    "micro": { "model": "fast", "effort": null },
    "low": { "model": "fast", "effort": null },
    "medium": { "model": "strong", "effort": null },
    "high": { "model": "strong", "effort": null }
  },
  "cache": { "mode": "disabled" }
}
```

Start on the fast model:

```sh
CLAUDE_ROUTER_PROVIDER=ollama claude --model your-fast-model
```

`cache.mode` sets the router's cost estimates only. It does not change the server's cache.

For a hosted provider, use its model IDs, efforts, context limits and real token prices. Set `billing: "credits"` for token-billed models. Choose the [cache policy](configuration.md#cache-behavior) that matches the provider. For a Codex-backed gateway, use the model IDs the gateway exposes. Set efforts, windows, billing and prices from your gateway and plan. See [Codex model coverage](evidence.md#codex-model-coverage) to rate them.

### Rules for model entries

| Field | Rule |
| --- | --- |
| Alias (`fast`, `strong`) | Your choice. Routes name aliases, not API IDs. |
| `efforts` | Only levels that Claude Code sends and the provider honors. |
| `efforts: []` | Use `effort: null` in every route. This omits routed effort, not model thinking. |
| Named efforts | A route uses only levels listed for that model. Names across providers are not equal. |
| `strength` | Orders models for routing. A higher price does not mean higher capability. |
| Prices | USD per million tokens. Use zero only when there is no token charge. |
| `imageInput` | The model's real input support, not the provider's general features. |

For every field, see [Files and precedence](configuration.md#files-and-precedence) and [Models and prices](configuration.md#models-and-prices). For subagent routes, see [Subagent routing](configuration.md#subagent-routing).

## Check the selected profile

1. Open `/router`. Check the provider name and file path.
2. Start on a model that a route uses, or run `/router on`.
3. Send a prompt. Check that the band names the expected model and effort.

If routing is unavailable, check the selected file first. Pane edits stay within the selected profile and apply from the next turn.
