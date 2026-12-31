# Claude Model Router

[![CI](https://github.com/alexei-led/claude-router/actions/workflows/ci.yml/badge.svg)](https://github.com/alexei-led/claude-router/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

**A Claude Code plugin that picks a fitting model and effort for each turn, and shows its choice above your prompt.**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/desktop-band-annotated-dark.png">
  <img src="docs/images/desktop-band-annotated-light.png" alt="The desktop Router band with a label under each part: the tier meter; model and effort, Opus 5.6 xhigh; activity, code; reason, clearly stronger; routing mode, balanced; the context and cache readings; and the Pin to a tier and Router controls." width="900">
</picture>

## The problem

Claude Code runs every turn on the model you selected. A commit message gets the same model and effort as a race condition. You can change the model by hand, but then you decide on every prompt, and each change can rebuild the prompt cache.

## How Router solves it

```mermaid
flowchart LR
  P["Your prompt"] --> C["Classifier<br/>how hard?<br/>what kind?"]
  C --> R["Router<br/>is a switch worth it?"]
  R --> M["Claude Code<br/>sends model<br/>and effort"]
  M --> B["Band shows<br/>model and<br/>reason"]
  classDef core fill:#ecfdf5,stroke:#059669,color:#064e3b
  classDef ext fill:#eef2ff,stroke:#6366f1,color:#1e1b4b
  classDef stay fill:#f1f5f9,stroke:#64748b,color:#0f172a
  class R,B core
  class C ext
  class P,M stay
```

1. A small classifier rates the turn: a **tier** (how hard) and an **activity** (what kind of work).
2. Router looks up the route. It switches only when the evidence is strong enough, the context fits, and the cache cost is acceptable.
3. Claude Code sends the request itself. Router selects the model and effort. It is not a proxy.

| Tier     | Default route     | Exception by activity                             |
| -------- | ----------------- | ------------------------------------------------- |
| `micro`  | Haiku 5.5 · medium |                                                   |
| `low`    | Haiku 5.5 · high   | Code, debug, plan and review: Sonnet 5.6 · high   |
| `medium` | Opus 5.6 · medium  | Ops, such as running commands: Haiku 5.5 · high   |
| `high`   | Opus 5.6 · high    |                                                   |

You can [change every route](docs/user-guide.md#edit-routes-and-policy). [How routing works](docs/routing.md) explains the choices.

## Quick start

You need a current Claude Code and a key for one [classifier](#classifiers-and-privacy), or a local [Ollama](https://ollama.com) model. If your Claude Code is too old, Router names the version it needs and changes nothing.

```sh
claude plugin marketplace add alexei-led/claude-router
claude plugin install router@alexei-led-claude-router
claude --model claude-haiku-5-5
```

1. In Claude Code, run `/plugin configure router` and save the key. Jev is the default classifier.
2. To use another classifier, run `/router` and select it on the **Classifier** tab.
3. Send a prompt. The band shows the model, the effort and the reason.

Keep **Table** for predictable routes. To let Router choose the model and effort for this project, run **`/router engine auto`**. Start with **Balanced**. Use `/router mode cost` to favor lower-cost routes or `/router mode quality` to favor stronger models. No other setting is needed. [Upgrading from 1.43?](docs/user-guide.md#upgrading-from-143)

To stop routing, run `/router off`. For the desktop app and VS Code, see [Start a session](docs/user-guide.md#start-a-session).

## See where your turns went

<table>
<tr>
<td width="50%" valign="top">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/desktop-pane-now-dark.png">
  <img src="docs/images/desktop-pane-now-light.png" alt="The Now tab: the current route, next-turn effort and a pin button per tier, plan usage bars, context and cache, and this session's cost against no routing with a strip of replies by tier.">
</picture>

_Now: the current route and why, next-turn controls, plan usage and this session. Sample data._

</td>
<td width="50%" valign="top">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/desktop-pane-usage-summary-dark.png">
  <img src="docs/images/desktop-pane-usage-summary-light.png" alt="The top of the Usage tab: period buttons with 7 days selected, and a summary of estimated cost against no routing for the main conversation and the subagents.">
</picture>

_Usage: estimated cost against no routing for the same tokens. Sample data, not a measured saving._

</td>
</tr>
</table>

Costs are list-price estimates. The [coding agent routing report](docs/reports/routing-benchmark.md) compares costs and test results for one project. It does not establish savings. See [Evaluation](docs/evaluation.md).

## Control it

| To                                     | Do                                                                                       |
| -------------------------------------- | ---------------------------------------------------------------------------------------- |
| Open the pane                          | `/router`, or **Router** on the band                                                     |
| Turn routing on or off                 | `/router on`, `/router off`                                                              |
| Lean cheaper or stronger               | `/router mode cost\|balanced\|quality`                                                   |
| Switch to a named set of routing changes | `/router use <name>`                                                                  |
| Pin the next turn to a tier            | `/router pin micro\|low\|medium\|high`                                                   |
| Change the effort of the next turn     | `/router effort up\|down`                                                                |
| Move one turn from the prompt          | Start it with `morethink`, `highthink`, `maxthink`, `lessthink`, `lowthink` or `nothink` |
| Summarize this session’s costs and moves | `/router report` |
| See why each turn ran where it did     | `/router decisions`                                                                      |

The [user guide](docs/user-guide.md#change-routing) lists every control.

## Classifiers and privacy

For classification, Router sends text only to the classifier you select. The opt-in [consultant](docs/user-guide.md#consultant) sends a separate context packet to another model for advice instead of making some switches.

| Classifier                                            | Credential                          | Prompt text goes to     |
| ----------------------------------------------------- | ----------------------------------- | ----------------------- |
| Jev, the default ([typesafe.ai](https://typesafe.ai)) | Jev API key                         | typesafe.ai             |
| Clef 2, Clef Flash, Clef Omni                         | Cloudflare API token and account ID | Cloudflare              |
| OpenAI, `gpt-6-luna`                                  | OpenAI API key                      | OpenAI                  |
| Valar Joey, Valar Elephant                            | Valar API key with Decisions access | api.valarhq.ai          |
| Ollama                                                | None by default                     | This machine by default |

Router sends the current prompt and some recent dialogue. It masks [text that looks like a secret](docs/configuration.md#classifier-secret-redaction) first, but it can miss one. See [what Router sends](docs/architecture.md#text-sent-to-a-classifier). If you turn on [`context.sendNamedFile`](docs/configuration.md#send-a-named-file-to-the-classifier) (off by default), it also sends the start of a file your prompt or a subagent's task names, and a short digest of a longer one.

## Documentation

| I want to                                                  | Read                                                                              |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Use the band, the pane and the commands                    | [User guide](docs/user-guide.md)                                                  |
| Understand tiers, activities, modes and engines            | [How routing works](docs/routing.md)                                              |
| Change settings, or let the Auto engine pick from a catalog | [Configuration](docs/configuration.md)                                           |
| Use DeepSeek, z.ai, MiniMax, MiMo, Kimi or my own endpoint | [Providers](docs/providers.md)                                                    |
| Mix several providers in one session                       | [model-proxy profile](docs/providers.md#mix-anthropic-and-deepseek-with-model-proxy) |
| Know what is measured and what is not                      | [Evaluation](docs/evaluation.md)                                                  |
| Work on the code                                           | [Contributing](CONTRIBUTING.md) and [Architecture](docs/architecture.md)          |

[Changelog](CHANGELOG.md) · [MIT license](LICENSE)
