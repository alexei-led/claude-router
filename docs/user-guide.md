# User guide

How to install the router, read its band, use its pane and change its routing. For why a turn ran on a model, see [Routing](routing.md). For every `router.json` key, see [Configuration](configuration.md).

## Start a session

1. Install the plugin:

   ```sh
   claude plugin marketplace add alexei-led/claude-router
   claude plugin install router@alexei-led-claude-router
   ```

   To load a checkout instead, start Claude Code with `--plugin-dir /path/to/claude-router`. The router needs Claude Code at or above `MIN_CLAUDE_CODE` in [`lib/config.mjs`](../lib/config.mjs). On an older build it names that minimum and keeps Claude's model.

2. Start with a full baseline model so routing has a known starting point:

   ```sh
   claude --model claude-haiku-5-5
   ```

   This example uses the default Anthropic profile. For another provider, see [Providers](providers.md).

3. Run `/plugin configure router` and save the credentials of your classifier:

   | Classifier | Credentials | Prompt text goes to |
   | --- | --- | --- |
   | Jev (default) | Jev API key from typesafe.ai | typesafe.ai |
   | Clef 2, Clef Flash, Clef Omni | Cloudflare API token and account ID | Cloudflare |
   | OpenAI | OpenAI API key | OpenAI |
   | Valar Joey, Valar Elephant | One Valar API key with Decisions access | Valar |
   | Ollama | None | This machine. See [Use Ollama](#use-ollama) |

4. Look at the band above the prompt. Before the first routed turn it shows a dim tier meter, the model, `ready` and the routing mode, such as `balanced`.

The desktop app, VS Code and mobile cannot open `/plugin configure`. Their **Set up** and **Credentials → Edit** show a card with a zsh command. Run it in a terminal. It asks for the key without echoing it or saving it in shell history. Then run `/reload-plugins` in the session. Do not paste keys into a model conversation.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/desktop-key-card-dark.png">
  <img src="images/desktop-key-card-light.png" alt="The Set up card: a command to run in a terminal that saves the classifier key without showing it, with Copy command and Done buttons." width="560">
</picture>

A fresh session starts with routing on when the session model is one the router can route. With `table` or `shadow`, that is a model that a tier or an enabled activity override runs. With `auto`, it is any model in the profile's catalog. On any other model routing starts off and the band says `not a routing tier`. `/router on` turns it on. Choosing a model with `/model` turns routing off.

A model that `selfRouted` names chooses the real model itself. While you use one, routing stays off, the band reads `routing off · model routes itself` and `/router on` is refused. See [Models that route themselves](configuration.md#models-that-route-themselves).

In this guide, `router.json` means the active profile's file. With `CLAUDE_ROUTER_PROVIDER=zai`, that file is `zai-router.json`. Pane edits go to the plugin store and never rewrite this file.

## Daily actions

| I want to | Do this |
| --- | --- |
| See why the last turn ran where it did | Read the band. Open **Router** for the full reason |
| Force one tier on the next turn | **Pin to a tier** on the band, or `/router pin <tier>` |
| Think harder or less on one turn | Start the prompt with `maxthink` or `nothink`. See [keywords](#move-one-turn-with-a-prompt-keyword) |
| Change effort one step on one turn | `/router effort up`, `down` or `cancel` |
| Stop routing for now | `/router off`, then `/router on` |
| Make routing cheaper or stronger | `/router mode cost` or `quality`. See [Modes](routing.md#modes) |
| Switch several routing settings at once | `/router use <name>`. See [Setups](#switch-between-setups) |
| See what routing cost | The **Usage** tab. See [Compare routing with no routing](#compare-routing-with-no-routing) |
| Free a model held after an error | `/router holds`, then `/router release <model>` |

## Read the status band

The band is one row above the prompt. Its colors come from your Claude Code theme. It reads left to right.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/desktop-band-annotated-dark.png">
  <img src="images/desktop-band-annotated-light.png" alt="The desktop band with a label under each part: the tier meter, Opus 5.6 xhigh, the code activity, the reason clearly stronger and the balanced mode on the left, context and cache readings, the Pin to a tier dropdown and the Router button on the right.">
</picture>

In the terminal the same readings sit in one text line:

```text
 1    2                3     4                  5               6              7         8
▂▄▆█ Opus 5.6 · xhigh  code  ↑ clearly stronger  Jev 88% ≥ 82%  switch ≈ $0.48  balanced  ctx 40%  cache 100% last  [ Router ]
                                                                                                                   9
```

| # | Reading | Meaning |
| --- | --- | --- |
| 1 | Tier meter | One bar per tier, lit up to the current tier: `▂` micro, `▂▄` low, `▂▄▆` medium, `▂▄▆█` high |
| 2 | Model and effort | What the router chose for this turn. After a fallback the band names the model that replied and omits effort |
| 3 | Activity | `code`, `debug`, `explore`, `plan`, `review`, `ops` or `docs`. Hidden when the reason already names it |
| 4 | Reason | `↑` up, `↓` down, `=` stayed, `…` waiting, `!` problem, `⏵` pin. Example: `↓ cheaper fits` |
| 5 | Classifier support | What the classifier gave the switch against the bar the policy required. Shows tenths when whole percents look equal |
| 6 | Switch cost | The price of the switch the policy weighed, mostly the cache the other model must write |
| 7 | Chips | Profile (only when not `~/.claude/router.json`), engine (only when not `table`), then the routing mode |
| 8 | `ctx`, `cache` | Context use of the model that runs next (yellow at 60%, red at 80%) and the share of input read from cache on the last reply |
| 9 | **Router** | Opens the pane. Drawn `[ Router ]` when there is room |

When the band is narrow, parts drop in this order: classifier figures, switch cost, profile chip, mode and engine chips, context and cache, activity, reason. The meter and model stay. Behind a classifier warning, the warning and its button come first. A pending pin and **Set up** stay: the pin's name, the effort and the route give way to the pin.

### On a narrow terminal

In a terminal under 72 columns, such as one a phone has taken over or a thin split, Router shows less. Wider terminals do not change.

- The band is one row: `▂▄▆█ Sonnet 5.6·high ↑`, then only a pending pin, `fallback`, the 5h window from 75% and the number of running agents. `!` before the model says it stands in for another: a fallback, or a model held out. The weekly window stays on your status line. The second row and the list of agents are left out, and your **2 rows** choice applies again on a wider terminal. Warnings and the off, unavailable and consulting states look as before.
- The pane opens on a short Now: routing on or off, the route and its reason, plan windows, session cost, effort, pin and the tabs. `1` shows all of Now, and `1` again goes back.
- The footer names a routing mode alone, such as `quality`.

A pane docked beside the transcript of a wide terminal keeps the full Now.

### Band states

The classifier needs a key:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/desktop-band-setup-dark.png">
  <img src="images/desktop-band-setup-light.png" alt="The band with the warning Jev: no API key, then Haiku 5.5 high with the reason no advice, a Set up button and the Router button.">
</picture>

Routing is off:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/desktop-band-off-dark.png">
  <img src="images/desktop-band-off-light.png" alt="The band with routing off after a /model choice: a hollow circle, Sonnet 5.6, routing off, a Turn on button and the Router button.">
</picture>

| Band shows | Meaning |
| --- | --- |
| `▂▄▆█ Haiku 5.5   ready   balanced` | Routing is on and waits for the first turn |
| `▂▄▆█ choosing…   Jev ≤ 1.5 s` | The classifier runs. The spinner says `Choosing model` |
| `⏵ next ▂▄▆ Opus·medium ✕` | A pin waits for the next turn. **✕** cancels it unless Router already started to apply it |
| `⚠ Jev: no API key [ Set up ]` | The classifier lacks a setting. Routing keeps the model |
| `⚠ Clef 2: no account ID [ Set up ]` | Clef has its token but no account ID |
| `⚠ Jev timed out [ Details ]` | The classifier failed or is paused. **Details** opens the pane |
| `○ Opus 5.6 · xhigh [ Turn on ]  routing off` | Routing is off. Claude's model answers every turn |
| `✕ Opus 5.6 · xhigh [ Fix ]  routing unavailable` | Nothing routes. **Fix** opens the pane. See [Troubleshooting](#troubleshooting) |
| `↷ Claude plan 5h limit · back 19:00` | The route's model is held out. See [When a model fails](#when-a-model-fails) |

**Turn on** and **Fix** stay at any width. A toast `Model changed: old → new · reason` appears when the router changes the model between turns. A pin or an effort-only change raises none. A `Choosing model` spinner shows while the classifier runs.

### The two-row band

Turn on the second row with **band: 2 rows** on the Now tab (terminal) or **Show session row in band** (desktop). The router remembers the choice. The row shows the session cost against no routing, in the numbers of the Now tab's **SESSION** block. On a Claude plan it leads with the plan windows:

```text
plan 5h ▰▰▰▰▱▱▱▱ 48% ↻18:00   7d 43%   session ≈$6.40 API estimate   −$1.84 (−22%) vs Opus 5.6   64 replies
```

For how to read these dollars, see [How dollars are paid](#how-dollars-are-paid).

### Subagents on the band

While subagents run, a row under the band lists them, one button each: `agents 2  ▸ ■ Haiku 5.5 Explore · retry usages ●`. It lists three agents, then `+N`. It never lists a teammate. Press one to open that agent's transcript. **◂ main** (terminal) or **← Main** returns.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/desktop-band-agents-dark.png">
  <img src="images/desktop-band-agents-light.png" alt="The desktop band with a second row listing two running subagents as buttons: Haiku 5.5 Explore with a filled square, and Sonnet 5.6 general-purpose with a hollow square.">
</picture>

In an agent's transcript the band names the model and who picked it:

| Band shows | Meaning |
| --- | --- |
| `agent ■ Haiku 5.5  ↓ from Opus 5.6 (Claude Code’s pick)` | The router moved the agent to a cheaper model. `↑` means a higher strength rank |
| `agent □ Opus 5.6  = Claude Code’s pick: the workflow sets it` | The agent ran on Claude Code's pick, and the band says why |
| `agent · model chosen at spawn` | The router has no record of the agent, such as after a plugin reload |
| `agent · keeps its own model (subagent routing off)` | Subagent routing is off |

A subagent gets one model, at spawn, and keeps it. For the rules, see [Subagent routing](configuration.md#subagent-routing).

## Open the router pane

Run `/router` or select **Router** on the band. Without a UI, as in `claude -p`, `/router` prints a short status. The pane has five tabs. Press a digit from 1 to 5 to select one.

Every tab shares the same frame:

- A header: `Router` with the version this session runs, the classifier status, the engine control (**table** or **auto**, plus **shadow** while diagnostics are active) and **On** and **Off**.
- A warnings line under the tabs: an ignored project config, a native fallback, missing classifier credentials, or [routes Auto cannot rank](evidence.md#unrated-routes).
- A line `Router 2.3.0 is installed. Run /reload-plugins to load it.` when a newer version was installed after the session loaded the plugin. The pane looks each time it opens.
- **?** next to the tabs: the version, links to the GitHub repository, its releases and issues, and what the numbers in the pane mean.
- A save bar at the bottom of **Routes** and **Policy**.

When routing is unavailable, the header reads `ROUTER  unavailable  Claude’s model is kept`, with the reason under it and no on and off.

### Now: what is running

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/desktop-pane-now-dark.png">
  <img src="images/desktop-pane-now-light.png" alt="The Now tab: current route, next-turn effort and a pin button per tier, plan usage bars, context and cache, and this session's cost against no routing with a strip of replies by tier." width="560">
</picture>

| Block | What to read here |
| --- | --- |
| **CURRENT ROUTE** | Model, effort, billing and the reason. If another model replied, the heading reads **Requested route** and a warning names the replier. Under an activity override a line adds the tier's own route: `code at low runs on Sonnet 5.6 · high · tier route Haiku 5.5 · high` |
| **NEXT TURN** | **Effort −**, **+** and **Cancel**, and one pin per tier. A newer pin or effort choice replaces the older one. With routing off the pane names Claude's model |
| **HELD OUT** | Models and accounts held after an error, each with a **Release** button. Shows even with routing off. See [When a model fails](#when-a-model-fails) |
| **PLAN** | Claude Code's 5-hour and 7-day windows with reset times, on a Claude plan. With [plan usage from claude-proxy](providers.md#plan-usage-from-claude-proxy), a row for each Codex or Synthetic plan account too: its used share, reset and the reading's age, or `unknown`. Yellow at 75%, red at 90% |
| **CONTEXT** | Context use against the window of the next model, and cache reuse of the last reply and the session. **details** adds counters |
| **SESSION** | Cost, difference against no routing, replies, agents and switches, then a strip that colors each reply by tier. See below |

The **SESSION** block in the terminal:

```text
SESSION  since 14:18 · 86 replies · 6 agents · 9 switches  ● 1 running  [ band: 2 rows ]
  ≈$8.97  API estimate · plan quota, not a charge  [ Usage ]
  −$4.09 (−31%) vs unrouted ≈$13.06
  main   ≈$6.45  ████████████████  −$4.17 vs Opus 5.6 · xhigh
  agents ≈$2.52  ██████░░░░░░░░░░  +$0.08 vs their picks
  tiers ███████████████████████████████████████████  2 replies per cell
        ▂▄ 41   ▂▄▆ 12   ▂▄▆█ 33
```

- **main** compares the main thread with your model. **agents** compares subagents with Claude Code's picks. The total difference also includes any [consultant cost](#consultant).
- **tiers** shows one cell per reply, up to 48. Past that, cells merge in pairs. A dot marks a reply that routing did not serve.
- Before the tenth main reply a line says `3 replies so far: one model switch can still move this a lot`.
- `▲ switches cost more than they saved` means cache rebuilds cost more than the cheaper models saved. **Policy** raises the bar for a switch.
- An effort-only profile shows `effort routing on one model: no saving is estimated`.
- Replies on a model with no list price show `no priced replies: cost unknown`.
- **Route switches** count turns whose model or effort differed from the turn before. A pin is not a switch.

**Shadow engine.** In `shadow`, Table serves the request. The proposals come from classic Auto, not the new Auto selection. **Why this route** compares the two. Press `d` or select **Candidates** to list up to eight routes from the latest Auto assessment, with capability, billing and reasons. **RECENT DECISIONS** shows the last five turns with the shadow agreement count. Use `/router decisions` for the full rows.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/desktop-pane-now-decisions-dark.png">
  <img src="images/desktop-pane-now-decisions-light.png" alt="The Now tab with the shadow engine: the Why this route lines, an open Candidates list, and under Recent decisions a table of three turns with a shadow proposal under the first and an overloaded error that held Opus 5.6 out under the second." width="560">
</picture>

### Routes: which model runs

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/desktop-pane-routes-dark.png">
  <img src="images/desktop-pane-routes-light.png" alt="The Routes tab: a grid of tiers by activities with the models they run, an editor card for code at High, a prompt caches note, and an Unsaved changes table with Discard and Save." width="560">
</picture>

| Part | What to read here |
| --- | --- |
| Activity routing selector | `off` or `on`. A yellow line says when overrides do not run |
| Grid | Columns are tiers, `micro` to `high`. The first row (**every turn** in the terminal, **Default** on a card) is each tier's own route. Each activity row shows its override, or `·` when it runs the tier's model |
| Cell marks | `°` built-in default override. **●** unsaved edit. `↷` held model |
| Cell editor | Model and effort of the selected cell, its state, **Use tier model** and **Restore default** |
| Prompt caches | How many caches the routes use. A switch to a cold cache writes the whole context again |
| **FALLBACKS** | Read-only chains and their status. A held target shows `✕`, the running one `◀ runs`. Edit `fallbacks` in `router.json` |

Select a cell with the pointer or Tab and Enter. Cells read `model·effort`, such as `sonnet·high`. A yellow note flags a cell stronger than the tier above, a cell that is the only one on its cache, and neighbor tiers with the same route. **Inherit tiers** (`r`) removes the stored tier routes and the start tier. For the default matrix, see [Default routes](routing.md#default-routes). A new model ID needs an entry in `router.json` `models`. See [Configuration](configuration.md#models-and-prices).

### Policy: how readily the router switches

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/desktop-pane-policy-dark.png">
  <img src="images/desktop-pane-policy-light.png" alt="The Policy tab: cards for routing mode and start tier, switching down, switching up, activities, credits and Consultant, with controls and short help, the profile settings file path, and an unsaved change with Discard and Save." width="560">
</picture>

| Control | Values | Effect |
| --- | --- | --- |
| Mode | cost, balanced, quality | Saved at once, with **Undo**. See [Modes](routing.md#modes) |
| Start tier | a tier | The tier a session starts from when its model is no tier's model |
| Votes to go down | 1, 2, 3 | Agreeing turns before a cheaper model runs. A new history needs one |
| Payback horizon | 1, 3, 5, 10 turns | A cache write must pay back within this many turns |
| Switching up | read-only | Needs classifier support of 75%, up to 90% as the switch costs more |
| Activity threshold | 50, 60, 70, 80% | Below it a new task runs its tier's model |
| Credits cap | $0.50, $1, $2, $5 | Largest cold cache write on a `credits` model. No effect without one |

The default is named beside a changed value. **Inherit policy** removes the stored policy overrides. The file path is read-only, with a **copy** button.

### Classifier: who advises

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/desktop-pane-classifier-dark.png">
  <img src="images/desktop-pane-classifier-light.png" alt="The Classifier tab: a card for the active classifier with its model, host, deadline and health, a row per other classifier with Set up and Use buttons, bars across sessions for how often the label fits the tools and how often a cheaper move went back up, and an Undo after a switch." width="560">
</picture>

| Part | What to read here |
| --- | --- |
| Active classifier | Model, **Sends** (the host that gets prompt text), **Deadline**, wait, **Health**, credentials |
| Other classifiers | Host, status, activity probe result such as `70/70`, p95 wait. **Use** switches. **Set up** adds credentials |
| **ACROSS SESSIONS** | Counts since the last reset. Needs data to show. See below |

Across sessions, each row appears when it has data. A bar with fewer than 10 counted turns is grey and says `too few to judge`.

| Row | Meaning | Colors |
| --- | --- | --- |
| **Label fits tools** | Share of turns whose tools fit the classifier's activity. A compatibility check, not accuracy | Green from 80%, yellow from 60%, red below |
| **Cheaper → back up** | Share of cheaper moves that led to an error escalation or a move back up by you | Green to 10%, yellow to 25%, red above |
| **Misses** | The two most frequent mismatches, such as `code → read ×3` | None |

See [Choose the classifier](#choose-the-classifier) to switch.

### Usage: what routing cost

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/desktop-pane-usage-dark.png">
  <img src="images/desktop-pane-usage-light.png" alt="The Usage tab over 7 days: period buttons, a summary table of cost against unrouted, a cost trend, a breakdown by activity, a worth-a-look note with a Routes button, Subagents and Consultant sections, and Delete history." width="560">
</picture>

The tab reads top down: period, summary, trend, breakdown, worth a look, cache writes, subagents, [consultant](#consultant), about these numbers, **Delete history**. In a terminal **Delete history** is under the period, so a short pane still shows it. See [Compare routing with no routing](#compare-routing-with-no-routing).

### Save and undo changes

- **Routes** and **Policy** share one draft. Changes wait until **Save** (`s`). **Discard** drops them (`d` on tabs other than Now). The draft survives a tab change. The tab reads **Routes ●** or **Policy ●**. A new session drops it.
- **Classifier** choices and deadlines save at once.
- An engine change saves at once as a project override, with **Undo**.

Saves apply from the next turn and never rewrite a JSON file. **Undo** (`u`) restores the last routing save from any tab. It refuses if the record changed since. **Clear overrides** removes only stored routing values. Hand-edited values still apply. **Delete history** leaves routing overrides alone.

Save from one session at a time. Writes to the same scope are last-write-wins, even for different settings. On a conflict, use **Reload**, discard the draft and reapply the edit. `/reload-plugins` rereads hand-edited files.

### Surface differences

| | Desktop app and VS Code | Mobile | Terminal |
| --- | --- | --- | --- |
| Band | One fixed row. Nothing appears on hover | Same, with a shorter route | One line. Hover shows controls |
| Tier pin | **Pin to a tier** dropdown. One entry per tier | Same. A pending pin keeps `⏵ next` and **✕** | Pins appear on hover, or on the Now tab |
| Turn routing off | **Off** in the pane header, or `/router off` | Same | Hover **Turn off**, `f` in the pane, or `/router off` |
| Session row | **Show session row in band** on Now | Same | **2 rows** on hover, or **band: 2 rows** on Now |
| Tabs | Names only | Names only | `[ 1 Now ] [ 2 Routes ] …`. Digits drop on a narrow pane |
| Credentials | Card with a command to run in a terminal | Same | Claude Code's secure dialog |

Hotkeys work while the pane has focus:

| Key | Action |
| --- | --- |
| `1` to `5` | Select a tab. On a narrow terminal, `1` on Now also switches between short and full |
| `o` or `f` | Routing on or off |
| `s`, `d`, `u` | Save, discard, undo |
| `d` on Now | Show or hide **Candidates** |
| `r` | **Inherit tiers** on Routes |
| `k` | Credentials of the active classifier |
| `p` | Next period on Usage |
| `g` | Next grouping on Usage |
| `c` | **What if** or **Trend** on Usage |

The hover controls need a pointer. From the keyboard use `/router off` or the pane. In a narrow terminal pane the engine control moves to its own line. If even that line does not fit, use `/router engine auto` or `/router engine table`.

<img src="images/mobile-band-and-now-dark.png" alt="The band and the Now tab at a phone width of 390 pixels: the band shortens its route to fit, and the cards stack with shorter text." width="300">

<details>
<summary>Terminal pictures of the band and the pane tabs</summary>

![Eight band states: routed to high, two rows on a Claude plan with the hover controls shown, two rows on an API key, a pending pin, a missing classifier key, routing off, an activity move with activity routing on, and cost mode](router-band.svg)

![Now: current model, billing and reason, next-turn effort and pin controls, plan windows, session cost and context](router-pane-now.svg)

![Now with the shadow engine: Candidates expanded and recent decisions](router-pane-now-decisions.svg)

![Routes: the activity routing mode, one grid of tiers by activities, the cell editor, the prompt caches and the unsaved overrides](router-pane-routes.svg)

![Policy: each control inside its sentence, with the default beside a changed value, the router.json file and the unsaved change](router-pane-policy.svg)

![Classifier: one row per classifier, the active classifier's deadline against its wait, the agreement with tools across sessions, and Undo after a switch](router-pane-classifier.svg)

![Usage over 7 days: the difference against unrouted, a cost table whose rows add up, tokens, cost by activity, cost by day and the cell worth a look](router-pane-usage.svg)

</details>

## Upgrading from 1.43

No migration is required. Table remains the default. Existing Auto selections keep their behavior until you choose Auto again.

- For automatic model and effort selection, run `/router engine auto` in the project. Start with Balanced. The change applies on the next turn. Use **Undo** to restore the previous choice.
- If you set `autoPolicy` yourself, that setting still wins. See [advanced profile settings](configuration.md#auto-policy) to remove an override.
- To go back to Table, run `/router engine table`. To use your own model without routing, run `/router off`.

**Before reinstalling 1.43**, switch each project where you selected the new Auto back to Table. Otherwise 1.43 ignores that project's saved overrides because it cannot read the new selection. Remove any 2.0-only profile settings before restarting the older plugin.

## Change routing

Routing changes through the band, the pane, `/router` words and prompt keywords. A pin, a mode or a keyword changes routing without leaving the default `table` engine.

### Commands

Type `/router ` and a letter to see the matching words in the prompt.

| Command | Result |
| --- | --- |
| `/router` | Open the pane |
| `/router on` | Turn routing on for the selected engine |
| `/router off` | Turn routing off and keep Claude's model |
| `/router engine <table\|shadow\|auto>` | Select the engine. Saved as a project override with **Undo**. Applies next turn. Values are case-sensitive |
| `/router effort <up\|down\|cancel>` | Step effort once on the last served model, or cancel. See [Change one turn's effort](#change-one-turns-effort) |
| `/router pin <micro\|low\|medium\|high>` | Pin the next turn and its tool continuations. Routing must be on |
| `/router mode <cost\|balanced\|quality\|default>` | Set this session's mode from the next turn. `default` clears it. A resume keeps it while it is among the 100 newest saved modes, or the session was resumed or ran a turn today or yesterday; after that the session uses the mode from your setup, project or profile |
| `/router activities <off\|on>` | Set activity routing. Saved as a project override with **Undo** |
| `/router use [name]` | Use a [setup](#switch-between-setups) for this session from the next turn, or `profile` to go back. With no name, list them |
| `/router save <name>` | Keep this session's routing changes as a setup |
| `/router forget <name>` | Remove a saved setup |
| `/router line <off\|moves\|all>` | Choose when a turn leaves a [route line](#the-route-line). Default `moves` |
| `/router report` | Print this session’s recorded costs and routing outcomes |
| `/router decisions [n]` | Print the last `n` routing decisions. Default 20, from 1 to 60 |
| `/router holds` | List held models and accounts. See [When a model fails](#when-a-model-fails) |
| `/router release <model\|account>` | End a hold early |
| `/router trace export` | Export the shadow traces. See [Traces and replay](evaluation.md#traces-and-replay) |

Other controls:

| Control | Result |
| --- | --- |
| `/model <name>` | Select a model and turn routing off, also when the session already runs it. The model picker, the SDK, an IDE and Remote Control do the same when the model changes. Closing the picker or declining the switch leaves routing on. Use `/router on` to return |
| **Turn on** and **Turn off** on the band | Same as `/router on` and `/router off` |
| **On** and **Off** on the pane (`o`, `f`) | Same |
| Pin on the band or the Now tab | Pin that tier for the next turn |

A mode moves each tier's route one step toward cost or quality. A pin and a `micro` turn do not move. The band shows the mode and where it comes from, such as `cost (session)`. When a mode keeps the model and changes only effort, the band adds `effort only`. For what each mode does, see [Modes](routing.md#modes).

### Switch between setups

A setup is a name for a few routing changes on top of your profile, such as “cheap for the next hour”. Make one in [`router.json`](configuration.md#setups), or change routing in the pane or with `/router` words and run `/router save <name>`.

1. Run `/router use cheap`, or press **cheap** in the `setup` row under the engine in the pane. The row shows once you have a setup.
2. Work. The setup applies from the next turn, and the band and footer name it. A resume keeps it, and other sessions do not change.
3. Run `/router use profile` to go back.

`/router use` also drops a `/router mode` setting, so the last command wins. A later `/router mode` changes only the mode, and the band shows it beside the setup's name.

While a setup is in use, **Routes** and **Policy** show the routes and policy it configures and cannot be edited, because a save would go under the setup. The mode then moves them as [Modes](routing.md#modes) describes. Edits you had not saved wait for `profile`. A change from elsewhere, such as `/router engine`, is refused when the setup sets that same setting.

### Consultant

The consultant is off by default. It gives the main model advice instead of taking over the turn. Before you turn it on, read [what Router sends](architecture.md#context-and-delivery). A call can send prompt text and recent file contents to the consultant model.

| Where | What you can do |
| --- | --- |
| **Policy**, after Credits | Set **Consultant** to **On** or **Off**. It saves at once with **Undo**. Change **Ask on**, **Ask**, **Effort** and **Switch when** with **Save**. A muted line previews the pair on a move to high, such as `on a move to high: Sonnet 5.6 asks Opus 5.6 at the route's effort`; with **Effort** set, it names that effort. A custom count and interval show as `from the file`. |
| Status band | While Router waits, `◆ consulting` shows the model, effort, trigger and elapsed time as space allows. Select **Skip** to continue without advice on the normal route. Esc stops the turn or prompt. |
| **Now** and the route line | A ◆ marks a consultation. To read its unchecked advice, select **Advice** in Now or **◆ advice** on the route line. The button needs a copy still in memory. After a reload, the outcome can remain without the button. |
| **Usage** | The cost table lists `consultant · N` when calls ran. The **Consultant** section (**CONSULTANT** in the terminal) shows outcomes, costs, duration and a breakdown by trigger for the selected period. |

For headless use, enable the consultant in the [profile](configuration.md#consultant). The completion timeout limits the wait when **Skip** is unavailable. Use `/router report` to [read the session totals](evaluation.md#consultant-in-the-session-report).

A call that **Skip**, Esc or a newer prompt stops records no cost: Claude Code reports no usage for a stopped completion. The consultant model can still bill for the part it produced before the stop.

### Move one turn with a prompt keyword

Start a prompt with a keyword to move that turn and its tool continuations, without a pin:

| Keyword | The turn runs |
| --- | --- |
| `morethink` | the router's choice, one effort level up |
| `highthink` | one tier above the router's choice |
| `maxthink` | the top tier, `high` |
| `lessthink` | the router's choice, one effort level down |
| `lowthink` | one tier below the router's choice |
| `nothink` | the bottom tier, `micro` |

- Only the first word counts, in any case, followed by a space, punctuation or nothing. `maxthink: fix the race` works. `please maxthink` and `maxthinking` do nothing.
- The classifier still answers. The mode and the activity choose the route of the tier the keyword lands on.
- A keyword skips the switching checks. Context and availability checks still apply, so a held model or a conversation too large for the tier's model sends the turn elsewhere.
- An effort keyword moves to the next level the model lists. At the top or bottom it stays. It is your choice, so `morethink` can reach `max`.
- The next turn routes as if the keyword turn had not run. On a long conversation the switch and the switch back each write the cache again.
- The router reads a keyword only from a prompt a person or another agent sent. A pin outranks a keyword. The keyword stays in the prompt.
- The band and the toast name it as the reason: `↑ maxthink`, `↓ nothink`.

### Change one turn's effort

If Opus replied at `high`, `/router effort up` requests Opus at `xhigh` for the next main turn and its tool calls, even if your session model is Haiku. `down` steps the other way. `cancel` clears a pending request. The router steps through the efforts the last served model supports and does not wrap.

- The pane's **Effort −** and **+** do the same.
- The band shows a pending change with the model, effort and cache class. `shared`, `separate`, `disabled` and `unknown` describe the provider's cache contract. They do not promise a hit.
- Without a matched served reply, or with an unsupported level, the command says why and changes nothing. After a tool continuation changed the effort, wait for a new reply before stepping again. `/clear` forgets the last reply.
- If the choice becomes unavailable at use, the band says `effort unavailable · your request` and Claude Code's request stands. Auto checks the [cold-write cap](configuration.md#policy-and-modes) again on tool steps. Recent cache misses can change the result.
- It selects no other model and does not change the task's demand. A newer pin or effort choice replaces the pending one.

### The route line

After a routed turn the router can add one dim row to the transcript in the band's words: `▂▄▆█ Sonnet 5.6 · high  ↓ cheaper fits  code`. A narrow window drops classifier support, then activity, then reason.

- `/router line moves` (default) adds the row on the first routed turn, after a model or effort change, or when a [consultation](#consultant) was recorded for the turn.
- `/router line all` adds it after every routed turn. `off` never.

No row appears for an interrupted turn, a subagent turn or a turn with routing off. The model never reads the row. `claude --resume` does not bring it back. The setting has no pane control and persists across sessions.

### Routing decisions

`/router report` prints a local summary you can paste into an issue. It contains counts and cost estimates, not prompts, file names, model names or error messages. **Delete history** resets the counts.

The main estimate covers priced main replies in completed turns. It excludes pending replies, unpriced replies, subagents and classifier calls. The report lists [consultant counts and costs](evaluation.md#consultant-in-the-session-report) separately. Without priced main replies, the main estimate is unknown. The pricing fraction covers only completed turns in the newest 60 decision rows, so it can describe fewer replies than the cost estimate. Cheaper moves and their recorded escalations, overrides and interruptions do not measure task success.

`/router decisions [n]` prints the routed turns' decision rows. A `ping` row is a [keep-warm ping](configuration.md#keeping-the-cache-warm) sent while a long tool ran, with its cost. A row holds the prompt's origin, the classifier's tier and activity with shares when available, the tier, activity, route and reason chosen, and at the turn's end how many replies were priced. With [a named file](#let-the-classifier-read-a-named-file) turned on, it also shows whether an excerpt went out. It holds no prompt, tool or file text. Rows based on tool activity do not show `asked`, because they did not ask the classifier.

For a held tier or activity move the row shows the mass and the bar it compared: `(upgrade-pending 52% vs bar 79%)`. A held move waits for a second vote or a checkpoint. A review that changes nothing joins the row before it: `3 checks until 19:18:12`.

Each session keeps its newest 60 rows. A turn keeps at most 10 and drops unchanged-route reviews and tool-based checks before route switches. **Delete history** removes them all. For `auto`, rows show demand, target, outcome and a conditional cost estimate, not measured savings. They also show why routes were not taken, such as `refused opus@high (context-full)`: see [Auto rows](auto-engine.md#auto-rows). For the reasons and moves, see [Every decision](routing.md#every-decision) and [Changes during a task](routing.md#changes-during-a-task).

The router checks the route again while a task runs. Prompts that continue a task, tool edits and background reviews can move it. The band then shows the move, such as `↑ code`, or what it waits for, such as `… cheaper after a check`.

## Edit routes and policy

Edit tiers, activity cells and policy on the **Routes** and **Policy** tabs. Changes stay a draft until **Save**. See [Open the router pane](#open-the-router-pane) for the controls and [Configuration](configuration.md) for the file keys. Project overrides, `router.json` and the built-in defaults layer in the order given in [Files and precedence](configuration.md#files-and-precedence).

To stop only the activity overrides, run `/router activities off`. Routing stays on and each tier runs one route.

## Choose the classifier

The router asks one classifier per turn. Saving credentials for several is fine. Only the active one is asked.

[Classifiers](configuration.md#classifiers) lists the models, hosts and deadlines.

To switch, select a row on the **Classifier** tab. It saves a project override at once and applies from the next turn. **Undo** returns. A turn already classifying finishes with the old classifier. The new one starts with a clean failure count.

The deadline choices are 500, 1,000, 1,500, 3,000 and 5,000 ms. It covers the whole advice attempt including a retry. Each classifier keeps its own.

Give a Cloudflare token Workers AI permissions only. The policy thresholds are starting values, not tuned on data, and classifiers can place the same prompt differently. After a switch, watch **Classifier support** on the band for a few sessions before you rely on it. For what is sent, see [Request flow](architecture.md#request-flow).

### Let the classifier read a named file

For prompts such as `read docs/plan.md and do it`, add `{ "context": { "sendNamedFile": true } }` to your profile `router.json` and run `/reload-plugins`. It is off by default. A project cannot turn it on.

When a prompt you type, or the task of a `classify` subagent, names a file in the project, the start of that file (up to 4,000 characters) goes to the classifier you selected. For a longer file, a short digest of all of it goes too: size, checkbox counts and Markdown headings. Router sends nothing for credential names, files outside the project, symlinks, binary files or text that looks like a secret. These checks match patterns, so an unusual secret can get through. `/router decisions` shows `file sent …` or why not for your prompts; for a subagent, the band says so when you view it. To turn it off, set it to `false`. See [every check](configuration.md#send-a-named-file-to-the-classifier).

With the setting on or off, [an unread document is not `micro`](routing.md#modes).

### When the classifier gives no advice

A turn gets no advice when the classifier times out, is unreachable, rejects the request, answers badly, is busy or is paused. That turn keeps the running route.

- After three such turns in a row, each further turn runs your session's model with your effort. While the classifier is paused after failures, a turn does so at once. The band shows `⚠ Jev paused after failures` and `! classifier unavailable · your model`.
- The first answer ends the run and routing resumes.
- A pinned turn asks nothing. It neither counts nor ends the run. A keyword still moves its turn.
- If your session's model cannot take the turn, the turn keeps its route. The model can be held out, too small for the context, unable to read an image in the conversation, or need its own history.
- A classifier without its key or account ID is not set up. It counts nothing. **Set up** adds the setting.

### Use Ollama

This section sets Ollama as the **classifier**, not the model that answers prompts. To route models on Ollama, use a [custom provider profile](providers.md#add-another-provider).

By default the router sends the request to Ollama on this machine without a key. A remote endpoint override sends it to that host. A cloud-backed model in Ollama can forward the request even through a loopback endpoint.

1. Pull a model: `ollama pull qwen3.5:9b`.
2. Start the server: `ollama serve`. The router calls `http://127.0.0.1:11434`.
3. Select the **Ollama** row on the **Classifier** tab, or set `"classifier": "ollama"` in `router.json`.

To use another tag, pull it and set `"classifiers": { "ollama": { "model": "<tag>" } }`. See [Ollama](configuration.md#ollama).

## Compare routing with no routing

The **Usage** tab compares routed cost with **unrouted**: your model on every main-thread reply, and Claude Code's own pick for every subagent, priced on the same tokens. Your model is the one `/model` or `--model` selected, at the session effort, when the reply ran. Prices come from `router.json`.

The period buttons are **Session**, **Today**, **7d**, **30d**, **Month** and **All**. Press `p` for the next. The pane remembers the choice. A period sums every session on those days, each against its own model.

```text
−$12.29 (−37%) vs unrouted

                              cost    vs unrouted    unrouted
main · 221 replies         ≈$15.33        −$11.78     ≈$27.11
  cheaper models                          −$12.29
  cache rebuilds                           +$0.51   4% of the saving
agents · 15                 ≈$5.60         −$0.51      ≈$6.11
─────────────────────────────────────────────────────────────
7 days · API estimate       ≈$20.93        −$12.29     ≈$33.22
```

| Row | Meaning |
| --- | --- |
| main | The main thread's replies against the same tokens on your model with one cache that never switched |
| cheaper models | Saved on replies that ran on models cheaper than yours |
| stronger models | Extra cost of replies on stronger models. Shown only when not zero |
| cache rebuilds | Cost of rewriting the cache after a model switch, and its share of the saving |
| agents | Subagents against the same tokens on Claude Code's pick |
| consultant | [Consultant calls](#consultant) against zero unrouted cost |
| keep-warm | [Keep-warm pings](configuration.md#keeping-the-cache-warm) against zero unrouted cost |
| total | The period's cost, difference and unrouted cost |

Each row reads across: cost minus unrouted equals the difference. Down the table, main, agents, consultant calls and keep-warm pings make the total. The three main parts make the difference for the main replies. A profile that mixes plan and credits models adds `credits estimate` under the total.

When replies have no comparison, the tab says `3 of 20 replies have no comparison: no saving is shown.` and shows cost alone. This is common with automatic provider caches. **What if** stays unavailable then. An effort-only profile says `Effort routing on one model: no saving is estimated`.

### How dollars are paid

Every dollar in the band, `/router`, the Now tab and Usage is an estimate: observed tokens at the API rates in `router.json`. It uses `≈` for every billing product. It is not an invoice or a measured quota use.

| Billing | What the figure means |
| --- | --- |
| Claude plan | `≈$8.97 API estimate` is a rate equivalent, not a charge. Plan windows show separately |
| API key or credits | The same estimate. Gateway billing, discounts and invoice rates may differ |
| Mixed profile, such as [model-proxy](providers.md#mix-anthropic-and-deepseek-with-model-proxy) | One sum and a credits subtotal: `≈$24.10 API estimate · credits ≈$4.10` |

The router finds plan billing from the plan windows Claude Code reports. Without them it treats the product as API or credits. The `billing` key in `router.json` sets the cold-cache credits cap, not the estimate's price. The totals leave out titles, compaction, server-side tools and classifier charges. Run Claude Code's `/cost` for the whole session cost.

### Break down and look closer

- **BY** splits cost by **Activity**, **Model** or **Tier**. Press `g` for the next. Select **▸** to open a row.
- The cost chart shows hours for Session and Today, weeks beyond 45 days, days otherwise.
- **What if** (`c`) prices the period's tokens on each model alone beside the routed cost. **Trend** (`c`) goes back.
- **WORTH A LOOK** needs 20 routed replies and lists up to three findings: a cell that carried a quarter or more of the cost, cache rebuilds that used 15% or more of the saving, and the cell that ran most above your model. Each has a button to **Routes** or **Policy**. The tab never says which model to use. It does not measure answer quality.
- **CACHE WRITES** shows what the routed replies' cache writes cost beyond a cache read of the same tokens, which is what a hit would have saved, by cause: `new context` is the normal tail on a cache that was read. The rest are writes a live cache would have read: `first request on a model`, `return beyond lookback` (more than `cache.lookbackRequests` requests on other models in between, six by default), `return after TTL`, `compaction`, `effort change` (on a model whose cache effort splits) and `unexplained` (a live cache that read far less than its last prefix). Under it each model has its replies, its **read** share (cache-read tokens of read plus written tokens) and its **hit** rate, the replies that read the cache. A reply served by a model other than the one Router chose has no cause, because the cache state Router tracks is the chosen model's. Replies recorded before this section existed have no cache record, so older periods show nothing. Replies that Router did not route are not counted.
- **SUBAGENTS** shows one square per agent in its model's color. Filled `■` means the router moved it. Hollow `□` means Claude Code's pick ran. **ROUTED** lists agent types with cost and **vs CC**. **NOT ROUTED** lists agents Claude Code picked, with why: `the workflow sets it`, `your model`, `its agent file sets it`.
- The daily records keep 400 days. **All** also counts older undated totals.

![What if on the Usage tab for this session, by tier: the same tokens on Haiku 5.5, Sonnet 5.6 and Opus 5.6 as your model beside what routing spent, as bars with the difference against yours](router-pane-usage-whatif.svg)

**Delete history** asks once more, then deletes the usage, activity and subagent records of every session and clears this session's counts. This session's records go at once. Others go in the background. If Claude Code exits first, the records not reached stay hidden and usual pruning removes most later. Nothing brings them back. For a shorter span, pick a period instead.

These figures hold tokens and output length the same, although another model can write more or less. A route that changes only effort costs the same per token and shows only its cache writes. For the method, see [Routing vs no routing](evaluation.md#routing-vs-no-routing).

### Check your own history

The cost doctor reads your local Claude Code transcripts and says where the input cost went. It changes nothing. From a checkout of this repository, with Node 22 or newer:

```sh
node scripts/cost-doctor.mjs [--days 30] [--window 300000] [projects dir ...]
```

It reads `~/.claude*/projects` and `CLAUDE_CONFIG_DIR`, or the `projects` directories you name. It reports main-thread input cost by context size, cache written again after it expired (during a tool call or while waiting for your next prompt), and cache written on model switches. `--window` is the context size it compares against. The output is an estimate at list price and holds counts, tokens, dollars and timestamps, never transcript text. It predicts no saving. Expiry is judged only for Claude models, which state how long their cache lives. A model with no list price is counted but not priced. Claude Code deletes transcripts after [`cleanupPeriodDays`](https://code.claude.com/docs/en/settings-reference#cleanupperioddays), 30 days by default.

It is not Claude Code's `/advisor`.

## When a model fails

The [consultant](#consultant) can advise after a [repeated command failure](architecture.md#when-router-asks). It does not replace the holds and retries for API errors below.

When a turn ends on an API error that is the model's fault, the router holds something out of routing and runs another model. A toast says so once: `Opus 5.6 held out of routing: overloaded, 5 min`.

```mermaid
flowchart TD
  A[Turn ends<br/>on an API error] --> B{Model's fault?}
  B -- no --> C[Nothing held<br/>Error shown]
  B -- yes --> D{Quota used up?}
  D -- no --> E[Hold the model<br/>for minutes]
  D -- yes --> F[Hold the account<br/>until reset or release]
  E --> G[Next turns run<br/>a stand-in]
  F --> G
  G --> H[Router re-runs<br/>the failed turn]
  G --> I[Hold ends<br/>route returns]
  classDef core fill:#ecfdf5,stroke:#059669,color:#064e3b
  classDef stay fill:#f1f5f9,stroke:#64748b,color:#0f172a
  classDef up fill:#fef3c7,stroke:#d97706,color:#451a03
  class A,B,D core
  class C stay
  class E,F up
  class G,H,I core
```

| Error | What is held | How long | What ends it |
| --- | --- | --- | --- |
| `overloaded`, or `rate_limit` with no quota sign | The model | 5 minutes, doubled per failed retry, up to 60 | The time, or an answer |
| `server_error` from the provider | The model | 2 minutes, doubled the same way | The time, or an answer |
| A sleep, a lost or refused connection, DNS or a certificate error | Nothing | None | Not applicable |
| `model_not_found` | The model | 1 hour | The time |
| `rate_limit` while a plan window is at 100% | The account (the Claude plan) | Until the latest reset plus 1 minute, at most 7 days | The reset |
| Spend cap in the error text | The account | To the monthly reset set in `accounts`, or 24 hours | The time, or an answer |
| `billing_error`, or a balance or credit text | The account | Until released | `/router release`, or an answer |
| `authentication_failed`, `invalid_request`, a cut-off answer, an unknown error | Nothing | None | Not applicable |

- A subagent's failure holds the model whose request failed first in its turn, not a fallback model Claude Code then tried. A used-up quota holds the account of the model that reported it; for a model that is not in `models`, only the Claude plan can be held. When that fallback answers, no failure is reported and nothing is held.
- A text that names a plan window (`session limit`, `5-hour limit`, `weekly limit`) is never a spend cap or a balance. A window needs one plan account. With plan models in two or more accounts, `rate_limit` holds the model only.
- An account hold stops every model on that account. Claude plan models share the account `plan`. Other models are their own account unless `models.<alias>.account` groups them. See [Accounts and fallback chains](configuration.md#accounts-and-fallback-chains).
- Account holds are kept in the plugin store, so other sessions and restarts see them. Model holds stay in the session.
- A reply from any model of a held account, with routing on, ends the hold: `<account> answered again: routing may use it`.
- A spend cap or balance hold has next tries: 1 hour after it was set, then each try with no reply doubles the wait, up to 24 hours. The toast, `/router holds` and the pane show `next try 14:00`. From then the next main turn that routes there can run it.
- Under `table` and `shadow`, a failed try on a model that was due for one holds it again and re-sends the same step once to a stand-in. A toast says `Opus 5.6 still limited → GLM 5.3`. `auto` never re-sends a request.

**Stand-in.** While a model is held, a turn that routes to it, a pinned turn too, runs:

1. The first allowed target of its fallback chain (`fallbacks` in `router.json`) that is not held, can take the turn's images and fits the context.
2. Otherwise the nearest tier's route on another model, at the turn's activity. Of two tiers as near, the stronger.

Both steps first skip a `credits` model whose first cache write is over [`cashCapUsd`](configuration.md#accounts-and-fallback-chains). If that leaves nothing, Router goes through them again without the cap, and `/router decisions` shows `over cashCapUsd` with the cost.

`auto` does not use a stand-in. It leaves a held model out of its candidates; if no rated route is strong enough, it takes [the strongest model left](auto-engine.md#a-held-model). A model that requires its own history is never swapped for another. When the hold ends, the next turn returns to its route without waiting for votes. The band shows `↷ Claude plan 5h limit · back 19:00`, or `! held out`.

**Re-run.** When a main turn ends on an error that the router held something for, and a free model can take it, the router submits a new prompt as a plugin message: `The last request failed on <model> (<cause>), so the router held it out of routing. Continue the task from where it stopped.` A toast says `Retrying on another model: <cause>`. At most 2 re-runs follow in a row, then `Stopped retrying after 2 re-runs in a row: <cause>`. A turn that a sleep or a lost connection cut off is also re-run, with no hold: `The last request was cut off: the computer slept or the connection dropped. Continue the task from where it stopped.` A subagent failure, a turn you interrupt and any other error that holds nothing are not re-run.

In the terminal, the first usage or spend limit opens Claude Code's own menu. Whichever you pick, it drops the router's prompt. The account stays held, so your next prompt runs on another model.

**See and end holds.** `/router holds` lists each hold, for example `plan (account) · window: 5h limit · back 19:00 · holds out …`. `/router release <model|account>` ends one early. A model held only through its account needs `/router release plan`. The **HELD OUT** block on the Now tab does the same with **Release** and **Undo**. Releasing is not a fix. A model that still fails is held again. Every main-turn failure adds a `failure` row to the decision record.

## Update or stop

To update a marketplace install, run `claude plugin marketplace update alexei-led-claude-router`, then `claude plugin update router@alexei-led-claude-router`, then `/reload-plugins` in each open session. Claude Code updates at startup when auto-update is on. For a checkout, update the files and restart with the same `--plugin-dir`.

To stop routing in a session, run `/router off`. To keep tier routing and stop the activity overrides, run `/router activities off`. To stop loading the Mod, run `claude plugin disable router@alexei-led-claude-router`, or restart without `--plugin-dir`. The Mod starts no process and keeps no session ledger.

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `no API key` or `no API token` | The active classifier's option is unset | **Set up**, or `/plugin configure router`. Save and start a new turn |
| `no account ID` | A Clef classifier has no Cloudflare account ID | `/plugin configure router`, save the account ID |
| Route stays on the current model | A timeout, failure or policy refusal | Read the band and the pane header. The router never bypasses a network refusal |
| `! classifier unavailable · your model` | No advice for several turns, or the classifier is paused | Check the pane header. Routing resumes with the first answer |
| Routing stopped after `/model` | Choosing a model turns routing off | `/router on` |
| `⚠ OpenAI rejected the key` | The key is wrong, revoked or lacks `gpt-6-luna` | `/plugin configure router`, save a valid key |
| `⚠ Ollama unreachable` | No server on `127.0.0.1:11434` | `ollama serve`, then a new turn |
| `⚠ Ollama timed out` | The model is loading, or the machine is slow | Wait one turn. If it recurs, raise `classifiers.ollama.timeoutMs` |
| `⚠ Ollama request failed` | The tag is not pulled, or Ollama rejected a setting | `ollama pull <model>`, or choose another model |
| Selected provider file is missing | The provider name selects a file that does not exist | Create it in the active Claude Code profile directory. Use `{}` only for built-in profiles. See [Providers](providers.md) |
| A custom profile with `{}` fails | No built-in catalog exists for that name | Define all four routes and their models. See [Add another provider](providers.md#add-another-provider) |
| Invalid configuration | The file is invalid, or project settings redirect the profile | Inspect the file shown in the pane. Remove project or local `HOME`, `CLAUDE_CONFIG_DIR` or `CLAUDE_ROUTER_PROVIDER` overrides |
| Old settings need migration | `router.json` has v0.8 gateway keys or the 1.1 `jev` section | Run the [migration](configuration.md#convert-an-older-file) |
| `v0.8 gateway settings remain` | `jev-router[1m]` or the `127.0.0.1:43170` base URL is still set | `/router` lists the keys. Remove them, then restart |
| `Pin not queued: session state unavailable.` or `Effort change not queued: session state unavailable.` | Router could not record the pending command. | Check the band before queuing the command again. |
| `No eligible model: routing state changed before dispatch.` | Effort-first Auto lost its reservation or detected a new hold. The native request uses the same model or another blocked model. | Review any pending pin or effort change before trying again. |
| Pane reads `ROUTER  unavailable` | Gateway settings or an invalid `router.json`. The line under it names which | Fix the cause and restart. Until then Claude's model answers, and `/router on`, `off`, `engine`, `pin` and `activities` reply with the reason and change nothing |
| Context reads unknown | No reliable estimate of the history | Keep the model, or start a new history. An unknown context blocks a move to a smaller window |
| Cost shows `—` or "no comparison" | Replies without a price or cache history | See [Compare routing with no routing](#compare-routing-with-no-routing) |

A session that starts with routing unavailable shows a toast with the reason. It shows once a day per cause and never under `claude -p`. The band and the pane keep saying it.

For the event flow and network deadlines, see [Architecture](architecture.md). For what the traces show, see [Evaluation](evaluation.md).
