# Changelog

## 2.6.2 (2027-01-01)

### Fixes

- A model that chooses the real model itself, such as a gateway's router, no longer gets routed a second time. List its names in the new `selfRouted` key, such as `["gateway-auto", "gateway-auto-*"]`. While you use one, routing is off, `/router on` is refused and subagents keep Claude Code's model. Before, `/router on` or a resumed session could replace it. The list is empty by default.

## 2.6.1 (2026-12-31)

### Changes

- With the Auto engine, `quality` now differs from `balanced` on the hardest turns. When a model's next effort is rated as high as its cheapest adequate one, `quality` runs that next effort. Before, both modes ran the same route there. The step never goes to `max` on a Claude or GPT model and never raises Fable, even if you wrote such a route. On GLM, Kimi, DeepSeek and MiniMax models `max` is the ordinary level after `high`, so the step can reach it. `autoTuning.qualityHeadroom: 0` turns it off.
- On the built-in Claude routes, hard work now runs Opus 5.6 at `high`. It ran at `xhigh` before. `quality` still runs `xhigh`, and `cost` now runs `medium`. Auto follows the same change in `balanced`. In a small own test (four hard steps in one Go project, 12 runs per effort), Opus passed all runs at `high` for $0.35 each and 11 of 12 at `xhigh` for $0.50. To keep the old route, set `routes.high.effort` to `xhigh`. For Auto, set only `models.opus.capability` to `{ "medium": 2, "xhigh": 3 }`, without the model's `id` or `contextWindow`.
- If your profile holds a copy of the built-in `opus` model from an earlier release, Auto stays on `xhigh` there. Router now names such a copy once per session. Delete its `capability` key to get the new ratings.

## 2.6.0 (2026-12-30)

### Changes

- In a terminal under 72 columns, such as one your phone has taken over, the band is one row: the model and effort, then only a pending pin, a fallback, the 5-hour limit from 75% and the number of running agents. `!` before the model marks a fallback or a stand-in for a held-out model. Your two-row choice returns on a wider terminal.
- On such a terminal `/router` opens a short Now screen that fits without scrolling. Press `1` for all of it.
- There the footer names a routing mode alone, such as `quality`, so it no longer takes a line of its own.

### Fixes

- In a narrow terminal a pending pin no longer disappears from the band, so you can see it and cancel it.
- At about 40 columns the band keeps **Set up** beside a missing classifier key.

## 2.5.0 (2026-12-29)

### Fixes

- On a Claude account that gets one-hour caching but reports no plan limits, such as Claude Enterprise, Router priced cache writes at the five-minute rate and treated the cache as cold after five minutes. Costs read low, keep-warm pings went out every few minutes and a model switch looked cheaper than it was. Router now takes the lifetime Claude Code reports. Older Claude Code builds that do not report it keep the previous rule. Records already kept are not recalculated.
- A session that only repeats a check, such as a review watcher that wakes every 15 minutes, stayed on its model for good, because Auto waited for a checkpoint that never came and wrote the expired cache again each time. When a prompt or a scheduled trigger starts a turn after the cache expired, Auto may now move to a cheaper route of the same capability. It still waits when the turn before left edits or a check that has not passed, when a finished background task woke the session, and before a move to a weaker route.
- `npm run verify` and `make verify` now count as a check, as `npm test` does: a pass lets a cheaper move go, and a failure holds it.

## 2.4.2 (2026-12-28)

### Fixes

- Auto no longer rates `deepseek-flash` with the benchmarks of DeepSeek's October build (1017). The name has served the December build (1214) since 2026-12-14, and a local overlay that rated only `max` made Auto run nearly every turn at `max`, the smallest included. Router now ignores overlay and bundled ratings for `deepseek-flash`, so under `classic` Auto the model is unrated: Auto keeps the effort you are on, `max` included. To have it choose, set `models.flash.capability` in your DeepSeek profile. Run the evidence import or probe again to drop the name from your overlay.

## 2.4.1 (2026-12-27)

### Fixes

- The output of local commands and `!` commands, and what you type after `!`, is no longer sent to the classifier or the consultant as part of your conversation. When Claude answers a `!` command, Router keeps the current model instead of classifying the output.
- When a plan account has used up a limit that does not refill (100%), Auto no longer waits out `minDwellRequests` to move your turns to a plan account under 85%, or to credits where it may use them. On the same task the move still waits for a checkpoint: a passed check, an edit to docs, a finished ops command or a read-only turn.
- `cashCapUsd` now also covers the part of a credits model's cache that a keep-warm ping did not renew. Once that part has expired, a model whose cache was only partly kept warm is held back when writing the rest would cost more than the cap.
- A pane of 40 columns or more, such as one docked beside the transcript in a 120-column terminal, no longer breaks its words in the middle: the header, the tabs, buttons and costs move to the next line whole, and the Usage tables put figures under their labels where they do not fit side by side.
- A narrow band still says that a file was sent for a subagent, instead of dropping the note.
- Resuming an old session while another one is starting no longer loses its saved routing on or off, `/router mode` or setup, and a session started, resumed or running a turn today or yesterday keeps them however many newer sessions there are.

## 2.4.0 (2026-12-27)

### Changes

- While a long tool runs in the main conversation, such as a build, a test run or a subagent you wait for, Router now keeps part of Claude's prompt cache from expiring, so the next request pays to write less of the context again. Shortly before the cache lifetime ends it asks the same model for a one-word reply over your conversation (`$.model.fork`): that sends the conversation to your model provider again and is billed or counted against your plan. The saving is partial: only the earlier part of the conversation is read from the cache and kept; the newest part is sent at the full input price and still written by the next request. The pings stop before they cost as much as writing that part again, show as their own **Keep-warm** line in the cost, and are listed in `/router decisions`. It is on by default; set `"keepWarm": "off"` to turn it off. No ping is sent on Amazon Bedrock, Google Vertex AI, Microsoft Foundry or with `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS`, where it would write the conversation again.
- The **Consultant** is no longer labelled experimental. It is still off by default.
- Cost doctor: `node scripts/cost-doctor.mjs` reads your local Claude Code transcripts and shows where input cost went (large contexts, expired cache, model switches), with advice. It changes nothing.
- With `context.sendNamedFile` on (still off by default), a file longer than 4,000 characters now goes to the classifier with a short digest of the whole file: its size, its open and done checkboxes and, for Markdown, its first headings. So it sees that a plan has 14 open tasks after the part it reads.
- With the same setting, a subagent that Router classifies also gets the start and digest of a file its task names. Claude writes that task, so Claude picks the file. `/router decisions` shows what went out for your prompts, and the agent's band for a subagent.
- When Router switches models, `/router decisions` now shows whether compacting the conversation first would have been cheaper, and `/router report` counts those cases. This is a trial that only records: Router never compacts and your routes do not change.
- Auto now leaves a plan that is near its limit for another of your plans, before it spends credits. With claude-proxy v0.10.0 or later and Claude Code 2.1.333 or later it sees your Codex and Synthetic usage, and the pane and `/router` show each plan account's used share, reset and the age of the reading.

### Fixes

- Shortening a long text no longer sends the classifier part of a secret in a format Router knows. Router now masks before it shortens a prompt, a recent message or a subagent's task, not after. A `curl -u` password on the line after an empty kubeconfig key field is now masked too. So is a kubeconfig client key below an empty `client-certificate-data:` field, which went out even from a short prompt. It knows common formats only, so a secret in another format can still be sent.
- Router no longer keeps the `/router mode` setting of every past session for good, so its store stops growing. The 100 newest are kept; resuming an older session uses the mode from your setup, project or profile.
- In Shadow, a session whose stored trace Router cannot read, for example one a newer version wrote, now saves its new events to a second record instead of saving nothing. The unreadable record is left as it is.

## 2.3.1 (2026-12-26)

### Fixes

- In `auto` with the `classic` policy, which a profile uses when it sets `"routingEngine": "auto"` and no `autoPolicy`: when the running model is rated too low for the work, such as after a change from code to docs, two hard requests in a row now move to a stronger one. Before, Router stayed because the difficulty had not changed. Expect more model switches and a slightly higher cost.

## 2.3.0 (2026-12-26)

### Changes

- Setups: name a few routing changes under `setups` in your router file, and switch a session between them with `/router use <name>`, or with the new `setup` row in the pane. `/router use profile` goes back.
- `/router save <name>` keeps what you changed in this session's routing as a setup for every project of the profile; `/router forget <name>` removes it.
- While a setup is in use, the Routes and Policy tabs show the routes and policy it configures and cannot be edited; the band and prompt footer name the setup.

### Fixes

- On 5.x Claude models, a prompt you queue while a turn runs can now take a new effort with it, instead of waiting for the next turn.
- After `/clear`, the band shows your project's or profile's routing mode at once, not `balanced` until the first turn.
- Opus, or any model from another family, no longer runs at `max` because you put it into a DeepSeek, z.ai, Kimi or MiniMax profile without an `effort`. It runs at the highest level it has below `max`, and the Routes tab shows that level. A `max` you write or pick yourself still runs. If you picked `max` for such a route in the pane before this version, pick it again: the pane had saved only the model.
- The transcript shows the whole command again, such as `/router pin high` instead of `/router`.
- An activity route that changes only the effort no longer counts as a second model: a profile with one model shows its effort mix instead of a savings comparison.
- A replay of a recorded session no longer picks a stronger route than the session did where an activity is set to **Use tier model**.
- In `auto` as you pick it in the pane, or with `autoPolicy` set to `effort-first`, `goal-first`, `session` or `episode` (`classic` does not change):
  - Several hard requests in a row now move to the stronger model even in a long conversation. One hard answer alone still has to justify the cost of the switch.
  - When the running model is rated too low for the work, such as after a change from code to docs, two hard requests in a row now move to a stronger one. Before, Router stayed because the difficulty had not changed.
  - The effort comes down again after hard work. A tool step, or one failed or unsure classifier answer, could leave it high for the rest of the session.
- When a text-only model is held out and the conversation has images, Router now uses the `fallbacks` you set for that model and respects `cashCapUsd`, instead of going straight to the strongest model that reads images.
- Router no longer hands a turn with images to your session's model when that model cannot read them and another one can. This could happen in the middle of a turn and while the classifier was out.
- In `table`, when the same check fails again and no tier above has a stronger route, Router no longer moves to a cheaper model on the next turns. While the failure is recent, that move waits for a few replies on the model and a checkpoint, such as a passed check.

## 2.2.2 (2026-12-26)

### Fixes

- When a model is held out after an error, a stand-in whose first cache write is over your credits cap (`cashCapUsd`) no longer runs while another stand-in is under it. If every stand-in is over the cap, Router still uses one instead of failing your turn, and `/router decisions` shows the cost.
- When a model was held out in the middle of a turn, the model that took over could be one that reads no images although the conversation has some, and the request failed. Router now checks this first.

## 2.2.1 (2026-12-26)

### Changes

- The Router pane shows the version this session runs, next to `ROUTER`. **?** also shows links to the GitHub repository, its releases and issues.
- When a newer Router was installed while a session is open, the pane says so. Run `/reload-plugins` to load it: a restart is not needed.

### Fixes

- When a subagent's model failed and Claude Code's own fallback model failed too, Router held the fallback out and kept the failed model in routing, so every next subagent failed on it. Router now holds the model that failed first.
- A model that lists its efforts out of order, such as `["max", "xhigh"]`, no longer gets `max` for a lower effort it does not list.

## 2.2.0 (2026-12-26)

### Changes

- **Defaults changed: Router no longer picks effort `max` by itself** for Claude, GPT and other models. `quality` mode now runs the hardest work on Opus 5.6 at `xhigh` instead of `max`, and `auto` leaves `max` out. GLM, Kimi, DeepSeek and MiniMax keep `max`, because they offer no `xhigh`.
- **`auto` no longer picks Claude Fable by itself.** It still runs for a route you wrote, when your session already runs it, or when your profile has nothing else. A `max` or Fable route you wrote keeps working, `quality` mode included. A fallback and the consultant no longer pass a GLM, Kimi, DeepSeek or MiniMax `max` on to another family. One case is left: in one of those four provider profiles, another family's model put into a built-in `max` route without an `effort` still runs at `max`.
- `/router decisions` now shows why Auto did not take a route: the routes it refused and the reason, how many routes are rated, unrated and excluded, and the classifier's probability for each tier.
- New, off by default: set `context.sendNamedFile` to `true` in your profile, and when a prompt you type names a file in the project (`read docs/plan.md and do it`), the classifier also reads its first 4,000 characters. Those go to the classifier you selected. Credential files, files outside the project, symlinks, binary files and text that looks like a secret are refused, but an unusual secret can get through. A project cannot turn it on.
- The consultant and the file excerpt refuse more credential names, such as `prod.env`, `api_keys.txt` and `*.tfvars`, and more password forms, such as `DB_PASS=`. Router also masks those forms in the text it sends to a classifier.
- When you type a prompt that names a document (`.md`, `.markdown`, `.txt`, `.rst`, `.adoc` or `.org`) the classifier did not read, Router no longer treats it as the smallest kind of task (`micro`): it counts as `low`, with the setting on or off.

### Fixes

- When a model is held out after an error, `auto` no longer drops a hard task to Haiku or to the lowest effort: it takes the strongest model left, at an effort that fits the task.
- When the hold ends, `auto` now goes back to the held model on your next turn. It could stay on the stand-in for the rest of the session.
- A `models` section copied from the built-in defaults carries `capability`, which silently turned your ratings off. Router now names the file and key to delete.
- "invalid router configuration" now names the router file and the setting that failed, and says when an unknown key may mean that your installed plugin is older than the file. It never shows a value from the file, and the `migrate-config` script no longer prints part of a file that is not JSON.
- A router file that holds only `null` is now reported as invalid. Router used to run its defaults without saying so.
- A turn with no eligible route now says so in plain words instead of `no-route-native`.
- A sleeping computer, a refused or lost connection, a DNS or a certificate error no longer makes Router hold a healthy model out and move your task to another one. After a sleep or a lost connection Router continues the turn; for the others, check your network and prompt again.

## 2.1.1 (2026-12-22)

### Changes

- Router's default Opus and Sonnet are now **Opus 5.6** and **Sonnet 5.6**, at the same prices and efforts as 5.5. Until a new benchmark snapshot measures them, they keep the ratings the 5.5 models had, and Router marks those as carried over, not measured. Update `id` in your profile's `models` if you pinned `claude-opus-5-5` or `claude-sonnet-5-5`.

## 2.1.0 (2026-12-21)

### Changes

- Experimental: turn on **Consultant** in **Policy** to ask another model for advice instead of switching on some hard prompts or repeated command failures. It is off by default, and each consultation makes you wait for the advice.
- On Windows, Router reads your profile and saves pane changes even when HOME is not set.
- Router uses the same prompt-cache lifetime to track cache warmth and estimate the cost of a reply, even if the setting changes mid-reply.
- `/router trace export` exports readable traces and reports how many unreadable records it skipped without deleting them.
- Subagent history shows the model that started, even if Claude Code forced a different model, and no longer counts an override that did not happen as a move.
- When a turn's decision history fills up, it drops checks that left the route unchanged before dropping a model or effort switch.
- In Shadow, a model pick just before a request goes out stops Router from sending it on the old route and marks the trace as incomplete.
- `/router decisions` no longer says `asked no answer` for tool-based checks that did not ask the classifier.
- At the top tier, Table starts a hold after repeated tool failures instead of moving down. The pane says it is staying because there is no stronger route.
- After repeated tool failures on an unrated route, Auto no longer picks a rated route on a weaker model or lowers the effort on the same model.

## 2.0.3 (2026-12-20)

### Changes

- Router no longer moves to a stronger route because Claude Code refused a tool call, a hook blocked it, or a file had to be read before an edit. Only a command that ran and failed counts as a failure.

## 2.0.2 (2026-12-20)

### Changes

- After repeated failures, Auto no longer tries an unrated route on a weaker model or at a lower effort while the current route is still eligible.
- Jev uses `jev-1.16.0` by default, TypeSafe's long-term support model. A `classifiers.jev.model` in your profile still takes precedence.

## 2.0.1 (2026-12-20)

### Changes

- Legacy Auto rates Synthetic `hf:` model IDs from their exact attested alias; other builds stay unrated.

## 2.0.0 (2026-12-20)

### Changes

- Choose **Auto** in the pane or run `/router engine auto`. Router can start light, adjust effort and check the cost of switching back after a hard step. **Table** stays the default. Start with **Balanced** in Auto.
- In the new Auto, **Cost** excludes Claude Opus and Fable and caps Sonnet and Haiku at xhigh. These limits restrict eligible routes, not total spending. **Quality** favors stronger routes.
- The pane shows Table and Auto even in a narrow dock. Use `/router engine shadow` for diagnostics. Shadow compares Table with classic Auto, not the new selection.
- **Candidates** marks provisional ratings and shows recent response times for comparable replies. Timing does not decide the route.
- Run `/router report` for a summary of this session’s priced replies, estimated cost and moves to cheaper routes. It leaves out prompts and error text.

### Upgrade

No migration is required. Existing Auto selections keep their behavior until you select Auto again. An explicit `autoPolicy` in your profile still takes precedence.

**Before downgrading to 1.43**, run `/router engine table` in each project where you selected the new Auto. Otherwise 1.43 ignores that project's saved overrides. Remove any 2.0-only profile settings before restarting the older plugin. [Upgrade and rollback guide](https://github.com/alexei-led/claude-router/blob/v2.0.0/docs/user-guide.md#upgrading-from-143).

## 1.43.0 (2026-12-18)

- With `"autoPolicy": "effort-first"` in your profile, Auto tries a different effort on the current model before switching models for ordinary work. Pins, recovery, and payment and quality preferences still take priority. Table remains the default. Existing Auto profiles keep their current selection policy.
- Router confirms a pin or effort change only after saving it. A temporary read error during reload no longer discards the queued choice.
- If you cancel a queued pin while Router reads the conversation, it no longer uses that pin. If the pin is already in use, Router tells you.
- Auto respects holds and exclusions when Claude Code uses a short model name, even during a classifier outage. A fallback to another model no longer shows the requested effort as the effort that ran.
- On a tool step after `/router effort up` or `down`, Auto now uses observed cache misses when it checks the cold-write cap. A request that no longer qualifies keeps Claude Code’s original route.
- A profile reload cancels pending routing decisions even if the new profile cannot load. Auto also remembers the first effort across a reload during a tool step.

## 1.42.1 (2026-12-17)

- A classifier key that a project's `.claude/settings.json` or `settings.local.json` sets in `env`, such as `TYPESAFE_API_KEY`, is no longer used. A cloned repository could turn a classifier on with its own key, so your prompts went out under its account. A key you saved with `/plugin configure router` still works in that project.
- Router also masks GitHub `ghs_`, `ghu_` and `ghr_` tokens, Stripe live keys, npm tokens, AWS temporary key IDs (`ASIA`), JSON web tokens, `*_PASSWD=` lines and the password in a URL such as `postgres://user:password@host` before it sends text to the classifier.
- An agent file in a project's `.claude/agents` whose frontmatter pads a line with whitespace around a stray carriage return no longer stalls subagent routing. Router read such a line in time that grew with the cube of its length, so a cloned repository could hang the spawn of an agent for minutes.
- A classifier endpoint setting of `.` or `..`, such as the Cloudflare account ID, counts as missing. The URL parser read it as a path step, so the request and your token went to another Cloudflare API path.

## 1.42.0 (2026-12-16)

- The Usage tab has a **Cache writes** section: what the period's cache writes cost beyond a cache read of the same tokens (what a hit would have saved), by cause (new context, first request on a model, return beyond the lookback window, return after the cache lifetime, compaction, effort change, unexplained), and for each model how many replies hit the cache and the share of its read and written tokens that were reads. A reply served by another model than the one Router chose is not given a cause. It counts replies from this release on.
- Router prices a model with an automatic cache, such as DeepSeek, Kimi or GLM, by how long that provider keeps it. A model you used a moment ago now counts its prompt at the cache price instead of a range from full hit to full miss, so switching to DeepSeek is no longer overpriced, and a short-lived cache (GLM-5.3-Flash on Valar, about 5 minutes) still counts as cold after a pause. Router also learns from each reply whether the cache really hit, and trusts that over its starting guess. Set `cache.lifetimeMs` and `cache.lookbackRequests` on a model to give the starting guess, for example 10 requests for GPT-6 through claude-proxy. What Router learns about a host is kept per model, whatever the effort, and stays when you delete history.
- A company gateway or proxy set with `ANTHROPIC_BASE_URL` no longer makes Router price an effort change as a cache miss. Calls through a gateway read the cache across efforts as direct calls do. Bedrock, Vertex, Foundry and `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS` still count as separate caches.
- Router holds the turn's effort on tool steps only on Claude Code 2.1.348 or newer, where this was checked. Older builds keep choosing effort on every step.
- On Claude 5.x models, Claude Code applies a new effort only on a request that carries your input, so an effort change inside a turn never ran. Router now chooses effort when the turn starts and keeps it for the turn's tool steps. A model change inside the turn still applies. The band, `/router decisions`, the savings and the dwell show the effort that was sent.
- In a profile with Claude's cache, a DeepSeek, GLM, Kimi, GPT, MiniMax, MiMo, Qwen, Gemini, Grok, Llama or Mistral model that has no `cache` setting is now priced by its own provider's cache, without Claude's write premium. Auto can pick it where it used to overprice a switch. A `cache` you wrote still wins.
- A Synthetic reply that reports its missed input twice, in the input and in the cache-write counter, is counted once, so the context size, the Usage tab and the band no longer double a cold start.
- Router no longer treats a Claude cache as warm for five minutes in every session. On a Claude subscription the main conversation's cache lasts an hour, so a model you left eight minutes ago still counts as warm. After more than six requests on other models Router counts the cache as lost, because Claude no longer finds it, even within its lifetime. Models with an automatic cache, such as DeepSeek, are not limited this way.
- Router can count the way back when it leaves a Claude model: after more than six requests elsewhere that model's cache is lost, so a late return pays a full rewrite. The new `policy.returnRule` setting is `shadow` by default: Router decides as before and records the move it would have made. Set `apply` to use it, `off` to ignore it.

## 1.41.0 (2026-12-15)

- Closing the `/model` picker or declining its switch, also `/model opus` on an older Opus, no longer turns routing off, and no longer counts as your move in **Cheaper → back up**. Picking the model you already run in the picker leaves routing on too; `/model <name>` with that model, or `/router off`, turns it off.
- **Delete history** sits near the top of the terminal's Usage tab, so a short pane no longer hides it or its question.
- A note under a bar on the Classifier tab breaks between its parts in a narrow terminal, not inside one.
- A model can have its own `cache` settings in `router.json`, so a profile that mixes Claude with DeepSeek, GLM or GPT prices each one by its own provider's cache. Auto can then pick a cheaper model it used to overprice, and the savings figures no longer charge Claude for tokens another provider's cache missed. Nothing changes until you set `models.<alias>.cache`.
- A model whose cache is `disabled`, on its own or for the whole profile, is compared at its full input price on every turn. Router no longer moves to one that looks cheaper but costs more each turn.
- The band names the router profile when a session does not read `~/.claude/router.json`: the config folder when it is not `~/.claude`, then the provider, such as `claude-team · model-proxy`. A second account and a proxy launch no longer look like the default profile.
- Router also masks lowercase key names with a prefix, such as `myapikey=` and `dbaccesskey:`, before it sends text to the classifier.
- **Cheaper → back up** no longer passes 100% after **Delete history** in another session, and it counts a model switch you make while the cheaper turn still runs.

## 1.40.0 (2026-12-14)

- Replay keeps a resumed session's turns from before the resume when its trace had to start over; the later turns count as omitted instead of excluding the session.
- Router masks secret-shaped text, such as private keys, API tokens, `Authorization` headers and `*_KEY=` lines, before it sends text to the classifier. Set `context.redactSecrets` to `false` to turn this off.
- The Classifier tab's **Cheaper → back up** bar now counts cheaper routes Router chose at turn start, also with activity routing off, and the times you raised the route afterwards (a higher pin, `/router effort up`, an up keyword, or a model switch). It also shows interrupted turns. `/router decisions` marks the turn where it happened. These counts start over in 1.40.

## 1.39.0 (2026-12-14)

- Open **Now** in `/router` to see the current route and adjust effort for one turn. With Auto or Shadow, compare the target with the move and press **D** to inspect candidates. On Now, use the **Discard** button to drop unsaved settings.
- When Claude Code substitutes a model, the pane labels the requested route and the band no longer shows the requested effort as if the other model had used it.
- Table, Shadow and Auto preserve native-history boundaries; compatible eligible stand-ins remain available, but no route crosses a model's `requiresOwnHistory` boundary.
- Same-task downgrades require fresh checkpoint evidence from normalized history after the last route change; a missing or stale cursor does not authorize the move.
- Balanced Auto may target an eligible plan alternative to a below-demand credit route only when known capability is no weaker across activities and its upper estimate is no higher; the target remains below demand and normal move gates apply.
- `/router effort up|down` requests one adjacent supported effort on the last served model for the next main turn; `/router effort cancel` clears it. Cache-sharing status is a hint, not a hit guarantee.

## 1.38.0 (2026-12-13)

### Summary

The direct MiniMax and z.ai presets and the standard Cloudflare classifier now use newer models. Jev remains the default classifier.

### Changes

- MiniMax runs `MiniMax-M4[1m]` on every default tier and subagent. The existing `flash` alias is unchanged. List prices rise from $0.15 to $0.80 for input and from $0.60 to $3.10 for output per million tokens.
- Direct z.ai uses `glm-5.4[1m]` for the flagship and accepts images there. The Flash route stays on `glm-5.3-flash[1m]`.
- The saved `clef` choice uses Clef 2. The original Clef's probe results no longer appear on that row.
- Private evidence imports recognize GPT-6.3 Astra, MiniMax M4 and GLM-5.4 without copying older ratings.

### Upgrade

Check [provider access and model IDs](https://github.com/alexei-led/claude-router/blob/v1.38.0/docs/providers.md#model-ids) before upgrading. Match Claude Code's launch model to the new preset and restart. A model outside the profile can leave routing off. Check custom prices and classifier endpoint overrides. Custom proxy catalogs are unchanged.

For Auto, [refresh private evidence](https://github.com/alexei-led/claude-router/blob/v1.38.0/docs/evidence.md#refresh-the-overlay) if you use it. Unrated models can lose to rated alternatives.

[Compare v1.37.1 to v1.38.0](https://github.com/alexei-led/claude-router/compare/v1.37.1...v1.38.0)

## 1.37.1 (2026-12-13)

For contributors and coding agents; the router itself does not change.

- `npm run verify` runs every CI check, and `npm run setup` now turns on the git hooks, so pre-push runs `verify` and gitleaks in every fresh clone and worktree.
- A new `PR rules` check fails a `lib/` or `hooks/` change that adds no line under `## Unreleased`, and a version change outside a `release/*` branch. The `skip-changelog` label waives the first rule for changes users cannot see.
- Biome refuses Node built-ins, `fetch`, `process` and timers in `lib/`, and both golden sets regenerate with `UPDATE_GOLDEN=1`.
- `npm run release -- prepare|tag|wait X.Y.Z` scripts the maintainer's release steps.
- AGENTS.md lists only the rules no tool checks, each with its reason; CONTRIBUTING.md gains a Releases section.

## 1.37.0 (2026-12-13)

### Summary

Auto now distinguishes subscription capacity from credits. A lower API price does not always mean less extra spending. Table remains the default.

### Changes

- **Cost** prefers a qualifying plan model. **Balanced** can use credits for a significant capability gain, or when a current Claude plan window reaches 85% usage. A notice explains the latter once per session. Router does not treat a Claude window as a Codex quota reading.
- **Quality** seeks extra capability for harder tasks. A qualifying plan route can replace an unrated starting effort on a credit model without inventing a capability score.
- Check the engine and mode in `/router`. Replay now splits estimates by plan, credits and unknown. A newer, shorter export no longer truncates a longer compatible trace.

### Upgrade

Update Router and reload your plugins before adding the optional `autoTuning` settings. Older versions reject that key. Existing profiles need no edits.

If you use Auto, check each model's `billing` setting. Balanced can spend credits to conserve a plan. Use `/router mode cost` to keep preferring the plan, or `/router engine shadow` to compare Auto while table routes. Cost mode is not a spending cap.

[Auto presets and tuning](https://github.com/alexei-led/claude-router/blob/v1.37.0/docs/configuration.md#auto-presets) · [Compare v1.36.0 to v1.37.0](https://github.com/alexei-led/claude-router/compare/v1.36.0...v1.37.0)

## 1.36.0 (2026-12-02)

- Select Valar Joey (`joey-1`) or Valar Elephant (`elephant-1`) on the `/router` Classifier tab. Both use the same Valar API key with Decisions access. Set it with `/plugin configure router` or `VALAR_API_KEY`. These classifiers send bounded prompt text to `api.valarhq.ai` when selected. Jev remains the default, and switching classifiers does not change your execution provider.
- The Classifier tab shows the active classifier's exact request model ID.
- The graphical credential setup command hides secret input for custom classifier endpoints, including credentials inserted into an endpoint URL.

## 1.35.0 (2026-11-29)

- Auto can exclude a model by mode or reserve it for failure recovery. For example, a profile can keep a premium model out of cost, reserve it for escalation in balanced, and leave it normally eligible in quality. The rule applies to the current model and tier pins, not just new targets. Install this release before adding `models.<alias>.autoUse` to a profile; older routers reject the unknown setting.
- A confidently simpler new goal or a verified reporting handoff can lower demand on the first vote. Ordinary tool-loop continuations still use the existing downgrade and cache safeguards.

## 1.34.0 (2026-11-29)

- Auto can rank Codex Sol, Astra and Terra at `max` using low-confidence bundled Terminal-Bench evidence when the profile has no declared or preset capability map.
- Refreshing the private Artificial Analysis overlay with `npm run evidence:aa -- --force` can rate Luna and other measured Codex efforts supported by your profile. Luna has no bundled rating. AA calibration uses values from the private refresh; no AA calibration scores ship with the package. Explicit capability declarations still win.

## 1.33.1 (2026-11-27)

### Summary

A patch release for the moments routing goes wrong. A classifier outage now falls back to your session's model, a project's router file can no longer stall turns or apply without notice, and the Classifier tab shows its figures across sessions as two judged bars.

### Upgrade

1. Run `/reload-plugins` or restart each running session. A session still on 1.33.0 cannot read a `shadow` replay record that holds an outage turn.
2. If a project `.claude/router.local.json` (or `<provider>-router.local.json`) sets a classifier deadline above 5000 ms, lower it or move it to your own `router.json`. Otherwise the whole project file is ignored.

### Changed

- **Across sessions is easier to read.** On the Classifier tab it is now two bars with a coloured verdict: **Label fits tools** (green from 80%, yellow from 60%, with this session's figure beside it) and **Cheaper → back up**, the cheaper moves followed by an escalation (green up to 10%, yellow up to 25%), then the commonest **Misses**. A bar with fewer than 10 counted is grey and says "too few to judge". The labelled turns moved into the heading, and **THIS SESSION** and the card's **Tool agreement** show only before there are counts across sessions. The **Code/ops/explore** and **Activity moves** rows left the pane; `/router` text still gives the `code/ops/explore` agreement.

### Fixed

- **A project file cannot stall turns.** A project `.claude/router.local.json` (or `<provider>-router.local.json`) that sets `classifiers.<id>.timeoutMs` above 5000 ms, the pane's largest deadline, is now ignored, and the warning names the setting. Your own `router.json` is not limited.
- **A project local router file no longer applies silently.** When a project local router file applies, each session start shows one toast with the file and the names of the settings it sets.
- **A classifier outage no longer keeps you on a cheaper model.** After three turns in a row without classifier advice (a timeout, a network error, a bad answer, a busy classifier), or at once while the classifier is paused after repeated failures, a turn runs your session's model until advice returns. The band shows the classifier's warning and, when there is room, `! classifier unavailable · your model`. Pinned and keyword turns run as before, and a classifier without credentials behaves as before. Like other turns the router does not route, these are not counted in **Usage**.

## 1.33.0 (2026-11-26)

### Summary

A minor release that makes the `auto` engine measurable and prices effort. With the private evidence overlay, `auto` and `shadow` price a route's output by its effort, so a top effort on a model with a cheaper token price no longer looks cheap. Shadow rows record what `auto` would actually serve and which capable routes a hard limit excluded, so they can be compared with the table fairly. Replay traces are about 5 times smaller and survive reloads, resumes and interrupts. The pane names routed cells `auto` cannot rank. Claude Code 2.1.332 or newer is still required.

### Upgrade

1. Run `/reload-plugins` or restart each running session. A session still on 1.32.1 or older does not recognise the new `trace:v3:` replay records: it counts them as other store bytes and does not evict or delete them.
2. Effort pricing needs the private evidence overlay (`~/.config/claude-router/evidence.local.mjs`, see [Evidence](docs/evidence.md)). Without it, estimates are unchanged. No configuration change is needed.

### Added

- **`auto` prices effort.** With the private evidence overlay (`~/.config/claude-router/evidence.local.mjs`), `auto` and `shadow` scale a route's next-turn output cost by its effort, from the overlay's cost per task and output price, so a top effort on a model with a cheaper token price is no longer priced like a lower effort. Without overlay values for both the proposed route and the one that produced the last reply, estimates are unchanged. The `cheaper` and downgrade switch checks still price output per token.
- **Shadow rows can be compared with the table.** Each shadow decision row now records the route `auto` would serve from the running route and why, the running route's capability, up to three capable routes that a hard limit excluded with the reason (such as `cash-cap`), and a profile tag without any path. `/router decisions` shows "auto would serve …", and the Now pane's shadow agreement counts the would-serve route. [Evaluation](docs/evaluation.md) describes a fair agreement measure.
- **The pane names routes `auto` cannot rank.** With `auto` or `shadow`, the router pane warns about routed cells whose capability is unknown: "Auto cannot rank deepseek@max, kimi-fast@high: set models.<alias>.capability".

### Changed

- **`cash-capped` outcome.** `auto` and `shadow` report `cash-capped` instead of `declared-below-demand` when a strong enough route was excluded only by the cash cap. The selected route is the same.
- **`-fast` models use their base model's evidence.** A model ID ending in `-fast` with no evidence overlay entry of its own takes the entry of the same ID without `-fast`, for example `GLM-5.3-fast` and `Kimi-K3.1-Pro-fast`. Prices still come from the profile.
- **Replay traces stay usable.** Shadow replay traces are stored about 5 times smaller, as `trace:v3:` records, and a session may hold 512 KiB (was 128 KiB): about 200 turns at 8 requests a turn. A refused or failed write, an interrupted request or a turn left unfinished at exit no longer makes the whole session unusable. A reload or resume stops the recording and keeps the earlier turns usable. A recorder failure while appending a turn marks the session incomplete, and a packed record with fields from a later version is rejected. Older `trace:v1` and `trace:v2` records and exports still replay.

## 1.32.1 (2026-11-26)

### Summary

A patch release that keeps a session working when a provider's quota runs out. A spend or usage limit now holds every model of its account until the limit resets, instead of one model for a few minutes, so routing stops sending turns that fail. The account is tried again on a backoff and released when it answers; a failed try is sent to the fallback model inside the same step, and a turn an API error ended is run again on another model. Checked live on a real enterprise spend limit. Claude Code 2.1.332 or newer is now required.

### Upgrade

1. Update Claude Code to 2.1.332 or newer. An older build shows routing unavailable and keeps Claude's model.
2. Run `/reload-plugins` or restart each running session.
3. For an account with a monthly spend limit, set its reset in `router.json`, such as `"accounts": { "work-claude": { "reset": { "monthly": 1, "tz": "UTC" } } }`, so a spend-limit hold lasts until then. Without it the hold lasts 24 hours, and the account is tried again on the backoff either way.

### Changed

- **Claude Code 2.1.332 or newer is required** (was 2.1.321): the failover below was checked on it. An older build shows routing unavailable and keeps Claude's model.

### Fixed

- **A spend cap holds its account.** The router now reads the error message Claude Code shows when the failure has no error details, so "You've hit your individual spend limit" holds the account until its reset (`accounts.<name>.reset`, else 24 hours) instead of the one model for a few minutes. More quota texts are recognised, and a message that names a plan window (session, 5-hour or weekly limit) is never read as a spend cap or an empty balance (a `billing_error` still holds its account as a balance).
- **A spend cap or empty balance is tried again.** After 1 hour, then 2, 4, 8, 16 and 24 hours, one main turn may try the held account again; an answer from any of its models, a subagent's included, in a turn with routing on ends the hold. `/router holds`, the pane and the hold notice show the next try. A hold written by 1.32.0 has no next try and ends as before.
- **A failed try does not end the turn.** Under `table` and `shadow`, when a due try of a held account, or the first request to a model after its availability hold ended, gets no reply, the router holds it again and, with routing still on and a stand-in that can take the conversation, sends the same step once to it, with a toast such as "Opus 5.5 still limited → GLM 5.3". The failed try leaves no error in the conversation and does not open Claude Code's usage-limit menu. A model with no earlier failure is not sent again.
- **A stand-in inside a turn has room for the conversation.** When the turn runs your session model with no tier, a stand-in with a smaller window than that model's, or too little room for the estimated context, is no longer chosen.
- **A turn that an API error ended is run again.** When the router holds something for a failed main turn and another model that routing can use is free, it submits a prompt that says which model failed and asks to continue, with the toast "Retrying on another model: spend limit". At most 2 re-runs follow each other; after that a toast says it stopped. In the terminal, Claude Code's own usage-limit menu, shown once per limit, drops that prompt; the account stays held, so your next prompt runs on another model.

## 1.32.0 (2026-11-26)

### Summary

A minor release that makes the router fast on a large store. Measured once each on a 4.9 MB store with about 3000 keys, with only the router loaded: session start went from 28 s to under 0.6 s, a **Router** press from over a minute to the pane in 0.2 s, and `turn.complete` from 72 s to about 1 s once the one-time background cleanup is done. RECENT DECISIONS is one line per turn, the band shows the routing mode in `balanced` too, and the README and provider guide are rewritten. No configuration change; Claude Code 2.1.321 or newer is still required.

### Upgrade

1. Run `/reload-plugins` or restart each running session. A session still on 1.31.0, or a downgrade, does not count the activity statistics and pre-1.23 savings totals this release moves into archive records; nothing is deleted, and 1.32.0 counts them.

### Fixed

- **The band's Router button opens the pane at once.** Claude Code runs a plugin's store calls one at a time and reads its whole store file for each. With a large store the router's reads before `$.ui.open` ran past the 10 s press budget, so the pane showed late or not at all, and the pane's own draw waited behind them and stayed empty. The pane now opens first, draws only from memory, and refreshes the counts kept across sessions from a timer.
- **Turns no longer wait on the shadow trace.** With `routingEngine: "shadow"`, each turn's end and each exit read every key in the store twice to check the trace size guard: up to 119 s of `turn.complete` on a large store, and about 23 s before the next prompt's first token. The trace flush now reads only the trace records, measures the rest of the store at most every 15 minutes or near the 3 MiB guard, and runs after the turn from a timer. The session's own counts are saved before the trace at exit.
- **Faster session start.** The router's `session.start` read one store record per session ever run (18 s on a 3000-key store), and Claude Code drops band presses until `session.start` settles. It now returns in well under a second, and the reads run afterwards from a timer, a slice at a time, so a press or a turn's own store call waits for one slice at most.
- **Smaller store, over time.** A session start folds other sessions' settled usage, subagent, metrics, activity and savings records into one archive record of its own, 10 records at a time with pauses, under a store lease that keeps a second session from folding while one does; the totals stay the same, also when a fold is cut off by an exit or a failed delete, the folded session itself included. The store has no atomic update, so a session writing its record inside a fold's own read-and-delete window can still lose that write; [Evaluation](docs/evaluation.md) lists the gaps. Only sessions with no usage in the last 30 days are folded. All but the newest 100 per-session `mode:` keys are deleted in the background.
- **Each request in a turn does less store work.** The auto|manual mode is no longer rewritten before every turn's first request, and the account holds are read once per turn instead of up to three times per request.
- **Presses redraw before they save.** Turn off/on, 1 row/2 rows and the Usage period update the band and pane before the store write. **Delete history** deletes this session's records at once and every other session's in the background; the reset marker already hides them from every reader, a record a session started over after the reset is kept, and a trace export leaves out the traces the background delete has not reached yet.
- **`/router mode` and the other words with values offer each value with what it does** (`mode cost`, `mode balanced`, …). Claude Code asks for suggestions only while a word is under the caret, so the earlier `mode ` row led nowhere.
- The band's hover controls no longer show a cut label (`p…`) when the pins do not fit; they are left out instead.

### Changed

- **New front page and a mixed-provider guide.** The README opens with what the router does, an annotated band and a short quick start; the long material moved to the linked pages. [Providers](docs/providers.md#mix-anthropic-and-deepseek-with-model-proxy) now walks through routing across providers in one session with [claude-proxy](https://github.com/alexei-led/claude-proxy): install, proxy configuration, router profile, launch and troubleshooting. Documentation errors about the engine setting, the band, the Jev probe and the desktop pane are corrected.
- **The band shows the routing mode in `balanced` too**, as a chip like `cost` and `quality`, and from the session's start rather than after its store read. Like the engine chip, it drops when the band is narrow.
- **RECENT DECISIONS on the Now tab is one line per turn**: when, how long, the tier and route that ran, the work, its requests and why, with at most two notes under a turn for a failure, a classifier error, a shadow proposal that differs, or a move inside the turn, and how often shadow agreed in its heading. It shows the newest 5 turns, at most 10 lines; `/router decisions` still prints every row. The graphical surfaces draw it as a table.
- **Decision records keep the moves.** A review that changes nothing joins the row before it with a count, its last time and its best support, and a long turn drops unchanged reviews first, so the start and every route change stay within its 10 rows. `/router decisions` prints `N checks until <time>` for a joined row.

## 1.31.0 (2026-11-23)

### Changed

- Routing changes made in the pane or with `/router engine` and `/router activities` now stay with this project and profile. Save, Clear and Undo never rewrite router JSON. Hand-edited `.claude/router.local.json` (or its provider-specific equivalent) can override profile defaults, and Policy shows the save scope and recovery controls. Save from one session at a time; overlapping saves to the same scope can overwrite each other.

## 1.30.0 (2026-11-23)

### Summary

A minor release that separates turning routing on from choosing its engine. The on-switch is now `/router on`; it always turned routing on for the engine already selected in the profile, and with `table` or `shadow` the old `/router auto` name read as an engine switch. `/router engine table|shadow|auto` selects the engine from the command or the pane header, saved to the profile with Undo. `/router auto` is no longer accepted; `routingEngine` stays the profile setting, and no other configuration changes.

### Changed

- **`/router on` replaces `/router auto`:** the command turns routing on for the current engine; it never selected the engine, and with a `table` or `shadow` profile the old name read as an engine switch. `/router auto` is no longer accepted. **`/router engine table|shadow|auto`** now selects the engine and saves it to the profile with Undo, and the pane header shows the three engines beside on/off. The band shows a chip (`auto` or `shadow`) only when the engine is not the `table` default.

## 1.29.0 (2026-11-22)

### Summary

A minor release that makes `auto` respect model and account holds, and lets it rank models from benchmark evidence instead of hand-typed capability alone: an optional private Artificial Analysis overlay, per-activity `capability` maps and a local probe for the cells public benchmarks leave empty. Nothing ships enabled: a profile's own declarations always win, the overlay stays under `~/.config/claude-router/`, and bundled benchmark data is generated but not applied as defaults. No configuration change; Claude Code 2.1.321 or newer is still required.

### Fixed

- **The `auto` engine now works with holds.** A model held out after a failed turn is never selected again while the hold runs, in any engine: `auto` excludes it from its candidates and moves off it at once, instead of re-selecting the model that just failed. Account holds (a used-up plan window, a spend limit, an empty balance) now route `auto` around every model on the account, so a full 5h window moves an `auto` session to a credits model. The pane's HELD OUT section and `/router holds` show account holds under `auto` too, the shadow proposal in the decision rows never names a held model, and replay traces record the held models so a replay agrees with the live column. Fallback chains stay a `table`/`shadow` feature: under `auto` the catalog is the fallback space. A session whose catalog declares no `capability` on any model gets a one-time toast that selection falls back to the cheapest.
- **Subagents respect holds.** When the router's own spawn choice is a model held out (or whose account is), it keeps Claude Code's own model instead; Claude Code's choice can still be the held model, as for main requests. A subagent's API failure holds the model its request ran, as a main-turn failure does, and a reply from that model ends the streak.

### Added

- **Artificial Analysis evidence overlay:** `npm run evidence:aa` fetches the free Artificial Analysis API into a private `~/.config/claude-router/evidence.local.mjs` (mode 600, never committed, refreshed weekly by default), giving auto routing per-effort capability priors for the configured models. See [Model evidence](docs/evidence.md).
- **Local evidence probe:** `npm run evidence:probe` measures the cells public benchmarks leave empty (per activity and demand tier) against the configured endpoint, with a dry-run plan, a spend budget and deterministic grading; probe values fill only cells the benchmark prior leaves unknown. See [Model evidence](docs/evidence.md#local-probe).
- **Evidence-aware auto routing:** when `~/.config/claude-router/evidence.local.mjs` exists, auto routing reads its capability priors for configured models that declare none, and ranks candidates by the current turn's activity. `models.<alias>.capability` values may now be a number or a per-activity map; with `activityRouting: off`, the `default` column applies. A missing or malformed overlay is ignored.
- **Evidence coverage and bundled data:** `npm run evidence:report` lists the cells the overlay fills, the unknown and low-confidence ones, and configured ids no entry matches; `npm run evidence:check` regenerates `lib/evidence.mjs` from the committed public snapshots and reports drift. The bundled values are not applied as defaults. See [Model evidence](https://github.com/alexei-led/claude-router/blob/v1.29.0/docs/evidence.md#update-flow).

## 1.28.0 (2026-11-19)

### Summary

A minor release that adds prompt keywords: start a prompt with `morethink`, `highthink` or `maxthink` to move that one turn up, or with `lessthink`, `lowthink` or `nothink` to move it down, without a pin. Unlike a pin, the classifier still answers, so the routing mode and the turn's activity choose the route of the tier the keyword lands on. The keyword serves its turn and tool steps, and the next turn routes as before. It works with the `table`, `shadow` and `auto` engines, and shadow replays run keyword turns as they ran. No configuration change; Claude Code 2.1.321 or newer is still required.

### Added

- **Prompt keywords:** start a prompt with `morethink`, `highthink` or `maxthink` to move that turn one effort level up, one tier up or to the top tier, and with `lessthink`, `lowthink` or `nothink` to move it down. Unlike a pin, the routing mode and the turn's activity still pick the route, and the next turn routes as before. The band shows the keyword as the reason. See [Move one turn with a prompt keyword](docs/user-guide.md#move-one-turn-with-a-prompt-keyword).

## 1.27.1 (2026-11-19)

### Summary

A patch release from a full audit of the plugin, fixing routing, hold, hook and pane defects. Routing no longer jumps up a tier when a cheaper move is blocked by the cash gate. Repeated errors escalate only after a real fix attempt. Workflow agents are routed on every built-in profile. Hook failures pass the request through instead of failing the step. Narrow panes no longer break their rows. One upgrade step: a `router.json` that puts a credits model on the account `plan` no longer loads; give that model another `account`. Claude Code 2.1.321 or newer is still required.

### Fixed

- **Policy:** a downgrade blocked by the cash gate stays on the running tier instead of moving up to a plan tier. One weak vote for a gated credits tier no longer jumps to the strongest plan tier; the gate waits for the votes and the bar. `upgradeVotes` or `downgradeVotes` above 3 now work in the table engine.
- **Escalation:** repeated tool errors escalate only when an edit attempt (an edit tool, or a command that writes a file) runs between the two failing calls, also inside one step of parallel calls. Rerunning the same failing command, reading or installing does not count.
- **Plan accounts:** `router.json` now rejects a credits model on the account `plan`, or keyed `plan` with no account of its own. Such a file no longer loads; give the model another `account`.
- **Workflow agents** are routed on every built-in profile (DeepSeek, z.ai, MiniMax, MiMo and Kimi too), classified like `general-purpose`.
- **Classifier answers:** route probabilities that add up to more than 1 are rejected as malformed.
- **Holds:** a Claude plan `rate_limit` that names credits no longer makes a balance hold that never ends; it is an availability hold. A held native model on a continuation turn gets a stand-in. **Release** and **Undo** update the held-out list, the band and the `/router release` typeahead at once.
- **Context window:** the band and the Now tab show the context gauge while a fallback stand-in, or a model no route runs, serves the turn.
- **Hook failures:** a step whose decision fails passes through as Claude Code built it, and an event hook that fails passes the event on. A mode the store cannot read no longer turns routing off. A turn that starts while the previous one is still starting is classified on its own prompt. An invalid `router.json` is read once per session start, not at every event. Turning routing off and on mid-decision routes the rest of the turn.
- **Decisions:** `/router decisions n` takes a whole number; a larger one shows 60 rows, and 0 or anything that is not a whole number gets a reply instead of 20 rows. A stored `auto` row with no lower cost bound no longer fails the command. A turn that ends on an API error keeps its end row. A turn whose completion fails no longer leaves its rows pending in `/router decisions`.
- **Reviews:** a mid-turn review still running when a turn ends no longer makes the next turn's classification `busy`. Reviews have their own classifier slot, failure count and pause.
- **Traces and scripts:** a pass-through step marks the shadow trace with a `gap`, which changes exported traces. `scripts/replay-traces.mjs` works through a symlink. A compaction's history reset no longer overwrites a newer loop write. An Svg tone without a hex falls back to accent.
- **UI:** the classifier pause reads `Paused until 13:41` in 24h time. The terminal Policy tab row `Start` is `Start tier`. The agents-per-day row starts at zero, with `·` for a day with none. The Usage tab on desktop shows a Trend card with **One day so far** for one bucket. Long classifier and model names, large session amounts and bar figures no longer overflow their cells. In a narrow pane the Now tab's NEXT TURN puts the activity reading under the route and wraps the override line, instead of breaking the tier meter and words apart. The Usage tab's SUBAGENTS summary and verdict rows break onto a second line the same way.

### Notes

- Not checked live: the error text of a real Claude plan rate limit that names credits, and how a live OpenAI Decisions answer rounds against the 0.001 probability tolerance.

## 1.27.0 (2026-11-19)

### Summary

When a model fails, the router now tells an outage from a used-up limit, runs the fallback models you list for it, and returns on its own when the provider recovers or the limit resets. A used-up Claude plan window holds every plan model until its reset, in every session. The Now tab shows what is held with Release and Undo, and Routes lists the fallback chains. No upgrade steps; Claude Code 2.1.321 or newer is still required.

### Added

- **Fallback chains:** `fallbacks` in `router.json` lists, per model, the models that run its turns while it is held out, such as `"opus": ["glm@max", "deepseek@max"]`. A bare entry takes the source's effort, an `alias@effort` entry its own. When no target fits, the nearest tier's route applies as before. The stand-in serves the turn and never becomes the running route, so routing returns to the model after the hold.
- **Failure kinds and account holds:** the router now tells an availability failure (the model is held for a time that doubles on each failed retry, up to an hour) from a used-up 5-hour or 7-day plan window, a monthly spend limit and an empty balance. These hold the whole account, the Claude plan for plan models, until the limit's reset or a release. A used-up window holds the plan even when other models pay credits, so Opus on the plan falls back to a credits model such as GLM; with plan models in two accounts the readings cannot name one, and it stays an availability hold. Account holds are kept in the plugin's store, so a new session sees them. A `billing_error` used to hold nothing; it now holds its account until released.
- **`accounts` and model keys:** `models.<alias>.account` groups models for one quota, `accounts.<name>.reset` (`monthly` day 1-28 and `tz`) sets when a spend limit resets, and `models.<alias>.requiresOwnHistory` marks a model that reads only its own thinking history, which the Kimi preset sets. A chain cannot mix such a model with another, and the nearest-tier rule never switches into or out of it from another model. See [Configuration](docs/configuration.md#accounts-and-fallback-chains).
- **`/router holds` and `/router release <model|account>`** list the holds and end one early. The prompt offers the words held now.
- **Pane:** a **HELD OUT** section on Now shows each hold with its cause, end and covered models, and **Release** with **Undo**; **why** reads `↷ Opus 5.5 held · fallback 1 of 2`. Routes shows a read-only **FALLBACKS** list and marks a held cell `↷`. The band and the switch toast name the cause and the end, such as `Claude plan 5h limit · back 19:00 → GLM 5.3 · max`.
- **Decisions:** every main-turn failure adds a `failure` row with the error word, the first 300 characters of Claude Code's error details, the plan readings, the kind and what was held.

### Notes

- Not checked live: what Claude Code's `error_details` holds on a real failure (it is optional, and every path works without it), a real 5-hour limit reading at 100%, a real `overloaded`, and a chain run on a provider that has to read another model's thinking history.

## 1.26.0 (2026-11-18)

### Summary

The router now routes around a model that fails, turns routing off when you pick a model in the picker, and draws the terminal pane in boxes with one pin dropdown. The pin row says it pins a tier, and the Now tab names the model you chose. 1.25.1 already shipped these changes, by accident, as a patch release; 1.26.0 is the same code under the version number that fits it. No upgrade steps; Claude Code 2.1.321 or newer is still required.

### Added

- **API failover:** when a turn ends because the model is overloaded, rate limited, failing on the server or not found, the router holds that model out for a few minutes (an hour when not found) and runs the next turns on the nearest tier's route on another model, pinned turns too. A toast and the route line (`! held out`) say so; when the hold ends, routing returns to the held route. The `auto` routing engine holds no model.

### Changed

- Terminal controls: from 72 columns the pane's Now blocks, the Policy controls and the active classifier sit in single-line boxes; the Now tab pins the next turn from one dropdown (pick a tier, or **No pin** to unpin) instead of a button per tier; and the band's Router reads `[ Router ]` when the band has room for it without dropping anything.
- Desktop, VS Code and mobile: the pane's five tabs are drawn as a segmented control, the same as the On | Off switch, with the same keys and 1-5 hotkeys.

### Fixed

- The "Routing off" toast now also shows on a desktop, VS Code or mobile surface that attaches after the session started, once per surface. The once-a-day rule per cause is unchanged.
- A model chosen in the model picker, or set from the SDK, an IDE or Remote Control, now turns routing off as `/model` does, so the router no longer overrides it.
- After you switch models with `/model` or the picker, the Now tab names the model you chose instead of the last routed one.
- The pin row no longer reads like a model picker: the Now tab's pin row and the band's pin dropdown are named for pinning the next turn to a tier, show the model that runs now, and point to `/model` (with routing off) for models no tier routes to, such as Sonnet. Closes #91.

### Notes

- Not yet checked live: the 2.1.321 floor itself (CI runs the engine tests on it), the pin dropdown, panes under 72 columns, API failover and the late-attach toast. They are listed in `BACKLOG.md`.
- The debug-log `ZodError` after routed subagent spawns and the `/router` transcript echo that drops its arguments were investigated and are unchanged; the findings are in `BACKLOG.md`.

## 1.25.1 (2026-11-18)

### Summary

Documentation and developer-guide work, and one fewer CI workflow. Pictures of the band and pane, drawn from the real component tree, now sit in the README and the user guide; CONTRIBUTING.md, AGENTS.md and CLAUDE.md describe how to work on the router. This release also carried the routing and pane changes listed under 1.26.0, which merged just before it was cut, so it is a minor release published as a patch. Use 1.26.0 or newer for the same code with matching notes.

### Removed

- The `ai-review` label and its GitHub workflow, which 1.25.0 added for maintainer-started AI reviews of pull requests. CI keeps its four checks.

### Docs

- Pictures of the desktop, VS Code and mobile band and pane (every tab, the Set up card, dark and light) in the README and the user guide, drawn from the real component tree by `npm run docs:desktop-images`. They approximate the Claude app's layout and colours.

## 1.25.0 (2026-11-18)

### Summary

The router's band and pane are now drawn natively in the Claude desktop app, VS Code and mobile instead of as terminal text. Running subagents show in the band, a quiet route line follows each turn, `/router` completes in the prompt, and workflow agents are routed. Claude Code 2.1.321 or newer is required.

### Upgrade

1. Update Claude Code to 2.1.321 or newer before you update the router (it was 2.1.289). Older builds refuse the new pane and band: routing stays off and the band says why.
2. Workflow agents are now classified like `general-purpose` agents: Haiku for exploration, Opus for clearly hard tasks, Sonnet for the rest. To keep Claude Code's pick for them, set `subagents.types['workflow-subagent']` to `null` in `router.json`. A workflow `agent({ model })` call keeps the script's model.
3. Terminal colours follow your Claude Code theme. Tiers, models and activities keep their colours.

### Added

- **Desktop app, VS Code and mobile:** the band is one fixed row (tier meter, route, reason; readings, a **Pin next turn** dropdown and **Router**), and all five pane tabs (Now, Routes, Policy, Classifier, Usage) are laid out as cards. **Set up** and **Edit credentials** show a copyable terminal line that saves the key with `claude plugin configure … --values-stdin`, because these surfaces cannot open the plugin settings dialog.
- **Subagents in the band:** while subagents run, a row lists them (three, then `+N`). Pressing one opens its transcript, and `◂ main` or **← Main** returns.
- **Route line:** one quiet row after a turn with the model, effort and why, such as `▂▄▆█ Sonnet 5.5 · high  ↓ cheaper fits  code`. By default it appears only when the route moved; `/router line all` shows every turn and `/router line off` hides it. It is not restored by `--resume`.
- **`/router` completion:** type `/router a` and the matching words appear (`auto`, `off`, `pin <tier>`, `mode <mode>`, `activities`, `line`, `decisions`, `trace export`), then their values.
- **Unavailable toast:** a session that starts with routing unavailable shows the reason once, at most once a day per cause.
- **Undrawable pane:** a **Router** press that opens a pane the surface cannot draw says why instead of showing nothing.
- **Workflow agents are routed** (see Upgrade). Claude Code 2.1.321 applies a model rewrite to them; this was checked live.

### Changed

- **Terminal layout:** warnings sit in one slot under the tab row on every tab; a pending pin shows on its pin button (press again to unpin); the band's hover controls draw on its own row instead of adding a line; a tab row too wide drops its digits before it squeezes. Details are in the [user guide](docs/user-guide.md).
- A resumed subagent is left alone: it keeps the model and record of its first spawn.
- **Contributing:** CI runs Lint, Types, Unit tests and Plugin as separate jobs with annotations on the changed lines. A maintainer can request an AI review with the `ai-review` label. Biome warnings and `tsc` strict null checks now fail the check.

### Fixed

- A pin's label names what pressing it runs: the tier's configured route on `table` and `shadow` in every routing mode (the dropdown, the pending-pin chip, the Now tab and the `/router pin` completion used to show the mode's adjusted route), and the tier alone on `auto`, which picks the model when the turn runs.
- A subagent's start no longer takes over the main turn's goal. Claude Code 2.1.321 raises that event for subagent loops too.
- Two turns that end together no longer lose each other's decision rows, two view updates at session start no longer drop one another, and a later turn no longer reads its origin as `unknown`.
- The pane no longer writes state while it draws, and a graphical render failure reaches the debug log instead of disappearing.
- The Set up command quotes the plugin id.

### Thanks

Thanks to @spark2ignite for the native band and pane for the desktop app, VS Code and mobile (#92), the largest change in this release.

### Notes

- A person has not yet checked light mode, VS Code, mobile, or the Usage tab's data views on screen, and the docs show terminal pictures only.

## 1.24.0 (2026-11-17)

### Added

- Opt in to stateful main-turn routing with `routingEngine: "auto"`. The default `table` behavior is unchanged; opt-in `shadow` records proposals while the table routes. Auto evaluation and default cutover remain pending. See [configuration](docs/configuration.md#routing-engine).
- Per-effort capability declarations guide auto and shadow. Anthropic seeds four balanced base-route pairs: Haiku 5.5 medium 0 and high 1; Opus 5.5 medium 2 and xhigh 3. These are user-derived policy judgments, not quality calibration. Other pairs and provider presets remain unknown. A supplied map replaces the preset; changing a model ID clears inherited capability. See [providers](https://github.com/alexei-led/claude-router/blob/v1.24.0/docs/providers.md#capability-evidence).
- Shadow collects bounded, text-free replay inputs. Traces exclude prompts, tool results, filesystem-path fields, classifier endpoints and credentials, but retain routing aliases and model IDs, including path-shaped IDs. `/router trace export` merges retained traces into JSON, overwriting the previous export and rolling over near 3 MiB. **Delete history** does not delete exported files. See [trace limits and privacy](https://github.com/alexei-led/claude-router/blob/v1.24.0/docs/evaluation.md#replay-trace-recorder).
- Offline replay from a checkout checks table fidelity before simulating auto. Coverage and exposure gates remain unavailable or not established; costs are conditional estimates, not savings or quality evidence. The recorded benchmark smoke checks harness mechanics on installed Router 1.23.1 only, not this checkout or an engine comparison. See [evaluation](https://github.com/alexei-led/claude-router/blob/v1.24.0/docs/evaluation.md#offline-automatic-engine-replay).

### Changed

- Equal-cost auto candidates favor the incumbent, then the lower sufficient declared capability. Estimates do not model unseen effort-dependent thinking tokens; mode margin supplies headroom. See [selection](docs/auto-engine.md#demand-target-and-move).

### Upgrade

Restart Claude Code after updating. Auto and shadow require explicit opt-in.

## 1.23.1 (2026-11-15)

### Fixed

- `cost` mode takes the tier below only when its model is cheaper per turn: a lower cache-read price, or an equal one and a lower input price. It compared input prices only, so in a mixed profile it could move to a model with a cheaper input but a dearer cache read (for example GLM-5.3-Flash below DeepSeek V4.1 Flash), which costs more on long sessions where almost all input is cache reads.
- A same-task move inside a tier waits for the dwell and a checkpoint by the same order, so the hold and `cost` mode agree on which model is cheaper.

### Upgrade

Restart Claude Code after updating. In a mixed profile, a mid-task move to a model that is cheaper per turn now waits for the dwell and a checkpoint, as a tier downgrade does. No configuration is changed automatically.

## 1.23.0 (2026-11-15)

### Changed

- Route adaptive ops by phase without changing the durable goal: accepted `reason` uses the same-tier `debug` preference; `produce` uses `code`. Accepted bounded `verify`/`execute` keeps the ops preference. Active modes, explicit user cells and existing switching gates still apply. An inherited weaker generic cell does not replace a stronger ops preference.
- Do not introduce a new ops discount for reporting or weak/missing/unknown phase. Keep an eligible continuation; consider the existing generic baseline on fresh uncertainty.
- Prefer Haiku 5.5 High in automatic quality selection, with one exception: medium bounded ops may use Xhigh. Deliberate higher settings, pins and other providers' supported efforts remain unchanged. The Xhigh empty-answer risk is provider-documented, not reproduced by the High-only pilot.
- Use declared `strength` ranks for capability and subagent direction, never tariffs. Unknown ranks stay unordered; prices remain economics inputs.
- Preserve accepted intent across equal pairs, upgrades, window restoration and refits. Refusals retain incumbent intent; phase-derived switches require actual support with unchanged labels.
- Label every cost readout as a configured-rate API estimate, including plan, credits and mixed profiles. `≈` marks estimates, not invoices or measured quota savings.

### Added

- `/router` distinguishes selected settings, the last recorded completed engine request and response-reported model. API-transmitted/served effort stays unknown. Existing event/coverage counters do not claim task acceptance.

### Upgrade

Restart Claude Code after updating. In custom mixed profiles, declare intended model `strength` ranks before relying on strength-based cross-model continuation or observed upgrades; unranked models are no longer ordered by price. No account, permission or provider configuration is changed automatically.

## 1.22.1 (2026-11-13)

### Changed

- Separate the task goal from the current phase. Implementation stays `code` through verification, commit and reporting; a supported command-only phase can still use `ops` after the normal routing gates. Mixed tests and fixes are not execution-only.
- Keep a bounded goal in session memory only on explicit new-task/continuation evidence. History-prefix and request-generation fences reject replaced context and stale reviews. Unassociated notifications cannot justify downgrades.
- Show goal, phase and effective activity separately. Start a separate goal-contract counter series; older turn-label counters remain stored until **Delete history**. Tool compatibility is explicitly not accuracy.
- Use Jev `jev-1.14.0` by default. Explicit model overrides remain unchanged; Ollama remains goal-only without phase or continuity.

No configuration migration is required. Restart the plugin session after updating. Synthetic checks do not establish better real-task quality, calibration or savings.

## 1.22.0 (2026-11-11)

### Added

- A decision row keeps the probability mass the policy compared and the bar it compared it with (`mass`, `bar`), for a tier move and an activity move up, taken or held. `/router decisions` shows them after the reason: `(upgrade-pending 52% vs bar 79%)`. A held move can show a mass above its bar: it waits for a second vote or a checkpoint. A `jump`, a move on the turn's own tool calls and a context or availability override show neither. Rows saved before this change still read.

### Changed

- The docs say what transcripts show about an effort change on the same model: the cache was kept in 102 of 104 changes, which supports pricing an effort-only move as no cache write. On Claude Code 2.1.322 an effort changed inside a turn was not sent in 6 of 6 cases, so the band and the decision record can name an effort that did not run. Counts and limits: [What we do not know yet](https://github.com/alexei-led/claude-router/blob/v1.22.0/docs/activity-routing.md#what-we-do-not-know-yet).
- The activity routing guide now says Sonnet 5.5 reads cached context at $0.10 per million tokens, half of Opus 5.5's $0.20, as it has since 1.21.0. Its 350K-token examples are recomputed: a move from Opus to Sonnet saves about $0.07 a request and takes about 22 requests to repay its cache write, and Sonnet to Haiku repays after about 9.

### Fixed

- Repeated tool failures no longer move a session to a weaker model when routing is turned on over a model no route names, such as Fable 5.2 on the defaults. That model was counted as the start tier's route, so failures on Fable at xhigh "escalated" to Haiku at high. The session's model is now the one in use: it stays unless a stronger route exists, and otherwise leaves for the start tier's route through the same checks as a routing-mode change. A model chosen with `/model` after routed turns still resumes the last routed route.

### Upgrade

Restart Claude Code after updating.

## 1.21.2 (2026-11-10)

### Added

- Claude Fable 5.2 as the `fable` model alias: $8 / $40 per million tokens, $0.20 cache read, all five effort levels. No default route runs it; set it in `routes` or `activities`, for example `"high": { "model": "fable", "effort": "high" }`. See [configuration](docs/configuration.md#built-in-defaults) for when it costs less per task than Opus 5.5.
- An effort-only move on Fable 5.2 is priced as no cache write, as on the 5.5 models.
- `availableModels: ["fable"]` allows Fable models. A versioned entry such as `claude-fable-5-1` still admits only that version.

## 1.21.1 (2026-11-05)

### Changed

- `cost` mode moves down sooner. A cheaper tier now needs 65% support (`downgradeMass` 0.65), down from 80%. In 578 recorded cost decisions the classifier chose `high` on 33% of answers, but the router ran `high` on 58%: none of the 136 answers for a lower tier cleared the old bar of about 0.87 at ~430k tokens. A weaker activity on the same task uses the same bar. The upgrade bar is unchanged.
- `cost` keeps the `high` tier's model and drops one effort level. `high` ops runs Opus 5.5 at high, not Haiku 5.5.
- `cost` at `low` takes the `low` route when its model is cheaper than the activity's. `low` code, debug, plan and review run Haiku 5.5 at high, not Sonnet 5.5 at medium, which scored lower on FrontierCode and costs more per token. On MiMo, `high` read-only work runs Pro.
- The session difference names what it compares with: `−$1.84 (−22%) vs Opus 5.5` when every main reply was priced against your `/model` and no subagent ran, else `vs unrouted`. The pane and `/router` add the unrouted amount: `vs Opus 5.5 ≈$8.24`.
- Below 10 main replies the count reads `3 replies so far` instead of `early` or `early sample`, and the pane adds why: one model switch can still move the difference a lot.

### Upgrade

Restart Claude Code after updating. A `modes.cost.policy` in `router.json` still overrides the new values.

## 1.21.0 (2026-11-04)

### Changed

- The band shows the tier meter (`▂` micro to `▂▄▆█` high) and the model instead of tier words, and activities as nouns: `code`, `debug`, `explore`, `plan`, `review`, `ops`, `docs`.
- One cost model for the band, the pane and `/router`. The session total includes subagents and says how it is paid: `≈ API value` on a Claude plan, `billed` on an API key or credits.
- Routing is compared with no routing: your `/model` choice for the main thread, Claude Code's own pick for subagents. Usage shows one table that adds up.
- The Now tab reads in order: next turn with a pin per tier, plan windows with reset times, the session cost, then context.

### Added

- `lib/prices.mjs`: every built-in price with its vendor's page and check date. All were checked on 2026-11-04.
- `npm run prices:check` compares those prices with the Anthropic, DeepSeek, Kimi, MiniMax and z.ai pages. A weekly GitHub Actions job opens a pull request when a price changes, or an issue when a page cannot be read. MiMo needs a manual check.

### Removed

- Claude Code's `/cost` value and the `/cost differs` warning. Run `/cost` for the whole session cost, side calls included.

### Fixed

- Sonnet 5.5 cache reads cost $0.10 per million tokens, not $0.20. Sonnet sessions read cheaper, and moving down from Sonnet saves less per turn. No golden routing decision changes.
- DeepSeek Flash is priced at half outside its peak hours (01:00–04:00 and 06:00–10:00 UTC, weekdays). A Chinese public holiday is priced at peak. `router.json` models can set the same `offPeak` rule.

### Upgrade

Restart Claude Code after updating. No router-file or record changes are needed.

## 1.20.1 (2026-11-03)

### Changed

- One cost measure everywhere: every dollar is the reply's tokens at API list prices, on a Claude plan too. Profiles that mix plan and credits models, such as model-proxy with Opus and DeepSeek, get back one sum, its cheaper, stronger and cache-rebuild parts, the ledger, `vs yours`, What if and findings. This replaces the 1.20.0 per-billing split and its `observed credits … · plan … · your models mix plan and credits` line.
- The band's session row, `/router` and the comparison-unavailable line say what the replies cost: `routing −$1.84 (−22%) vs Opus 5.5 · xhigh  =  −$2.31 cheaper models  +$0.47 cache rebuilds  ·  $6.40 at API prices · 64 replies`. `observed $…` and `est. at list prices` are gone.
- The Usage footer and pane help say what an API price is and what it means on a plan.

### Fixed

- Name provider models in readouts: `DeepSeek Flash`, `GLM 5.3`, `MiniMax M3.1 Flash`, `MiMo V2.6 Pro`, `Kimi K3.1 Pro` instead of raw ids such as `Deepseek-flash[1m]`.

### Upgrade

Restart Claude Code after updating. No router-file or record changes are needed.

## 1.20.0 (2026-11-03)

### Changed

- Keep plan and credits apart when a profile mixes them, such as model-proxy with Opus and DeepSeek. The band, `/router`, the Now tab and Usage give each billing its own difference against your model, `routing credits +$4.10 · plan −$50.00 vs Opus 5.5 · medium`, instead of one sum that added plan quota to paid credits. The ledger becomes a per-billing table; cross-billing parts, `vs yours` cells and findings are left out. Single-billing profiles read as before.
- Document how the model-proxy launch model sets both the fallback and the comparison, and which tier each launch model starts at.

### Upgrade

Restart Claude Code after updating. No router-file or record changes are needed: existing records split by the billing of the models they name.

## 1.19.2 (2026-11-01)

### Added

- Document the explicit `model-proxy` custom profile for mixed Anthropic and DeepSeek sessions through a separately started native proxy. No built-in mixed-provider defaults, endpoint switching or credential handling are added to the Mod.
- Verify two-provider route switching, response-ID normalization, profile isolation and selected-file saves with the existing native hook harness.

### Upgrade

Restart Claude Code after updating. Existing profiles need no changes. To opt in, create a complete `model-proxy-router.json` in the selected account directory and follow the proxy setup guide. Every selected provider receives the unchanged conversation history.

## 1.19.1 (2026-10-31)

### Fixed

- Keep observed spend, replies, tokens, activity breakdowns and trends when provider cache behavior prevents a savings comparison. The band and pane say `comparison unavailable` instead of `no replies yet`. Mixed periods label the comparable subset; unknown savings remain unknown.
- Normalize unsupported effort when comparing MiMo routes. An inherited session effort no longer makes the same no-effort model look like a different cache identity.
- Fit the Routes grid to narrow panes. Long labels are shortened without losing their built-in or unsaved markers; the cell editor retains full details.

### Upgrade

Restart Claude Code after updating. No router-file changes are needed. Usage records migrate automatically to version 3, preserving older comparisons; replies omitted by older releases cannot be recovered. Earlier releases cannot display version 3 records.

## 1.19.0 (2026-10-31)

MiniMax, MiMo and Kimi gain built-in provider profiles alongside DeepSeek and z.ai.

### Added

- `minimax` defaults use MiniMax-M3.1-Flash with low, medium, high and max effort. Legacy M3 ignores effort and is not used as a deeper tier.
- `mimo` defaults combine MiMo-V2.6-Flash and Pro. The router selects models without claiming undocumented effort levels; provider-default thinking stays on.
- `kimi` defaults use Kimi-K3.1-Pro throughout the conversation, with low, high and max effort. They do not mix K2/K3 thinking histories.
- Each profile includes activity and subagent routes, image/context metadata, API list prices and conservative cache accounting. [Provider tables](docs/providers.md#new-provider-modes) show every cost, balanced and quality combination.
- [Research and experiments](https://github.com/alexei-led/claude-router/blob/v1.19.0/docs/provider-experiments.md) record synthetic activity checks and native streaming tools. MiMo Flash's two format failures remain visible; no measured quality or savings guarantee is claimed.

### Fixed

- Cost mode skips unsupported effort levels when stepping down, rather than projecting back to the current level. Sparse ladders such as DeepSeek, z.ai and Kimi can now move max → high → low.

### Upgrade

- After upgrading, create `minimax-router.json`, `mimo-router.json` or `kimi-router.json` containing `{}` in the active Claude Code profile, then set `CLAUDE_ROUTER_PROVIDER` before launch. Missing or invalid files keep the native model unchanged.
- Start a fresh conversation when moving from another Kimi model to K3.1. Do not resume old model-specific thinking/tool history into it. Remove a fixed `CLAUDE_CODE_EFFORT_LEVEL` override to allow per-turn effort routing.
- Existing Anthropic users need no configuration change. Endpoint credentials and billing remain Claude Code's responsibility.

## 1.18.0 (2026-10-30)

The band and the pane now show one session cost readout: the same number, the same words, at the same moment.

### Changed

- The band's second row shows the answer and the parts that add up to it: `session  routing +$0.18 (+4%) vs Opus 5.5 · high  =  −$0.42 cheaper models  +$0.60 cache rebuilds  ·  34 replies`. Before, it showed `extra $0.18` beside only the largest cost (`cold-cache writes +$0.60`), which did not add up. On a narrow band the parts lose their words (`=  −$0.42 + $0.60`), then the reply count drops, then the parts.
- The Now tab's SESSION block starts with the band's row and the ledger that adds up to it, with **Usage** beside it. When cache rebuilds cost more than the cheaper models saved, `▲ switches cost more than they saved` follows with **Policy**. The cost line at the end of the block is gone.
- One vocabulary everywhere: `routing −$x (−y%) vs <model>`, `cheaper models`, `stronger models`, `cache rebuilds`. The Usage tab, `/router`, TODAY and SUBAGENTS use it too. The policy's estimate for the switch it weighs is now `next switch ≈ $x`, so it no longer reads like the cache rebuilds already paid.
- After a `/model` change the band names the models the session's replies ran against, as the Usage tab does, instead of repricing the session against the new model.

### Fixed

- The pane counts the replies of the turn still running, marked `(N live)`. Before, it counted a turn only when the turn ended, so during a long turn the band showed a cost the pane did not have.
- The band's session readout no longer starts over when Claude Code restarts a resumed session: it reads the session's usage record, as the pane does.

## 1.17.1 (2026-10-28)

### Fixed

- When the conversation fills more than 80% of every route's context window, the band and panel say `! context full` and the router keeps Claude's model. Before, they said `! model unavailable`, which read as an outage or an `availableModels` block. `model unavailable` now means only that: a model the allowlist blocks, one that overflowed its window, or one that cannot take images.

## 1.17.0 (2026-10-28)

Route models and effort within your configured provider. Anthropic remains the default. DeepSeek and z.ai gain built-in profiles, and other Anthropic-compatible providers can use custom profiles without another proxy.

### Added

- `CLAUDE_ROUTER_PROVIDER` selects `<provider>-router.json` in the active Claude Code profile. Selection stays fixed for the session, including pane Save/Undo. Missing or invalid selected files warn and preserve Claude Code's model and effort instead of falling back to `router.json`.
- DeepSeek Flash defaults route `low`, `high`, and `max` effort on one model. z.ai defaults combine GLM-5.3-Flash and GLM-5.3, with activity-specific routes.
- Custom profiles support OpenRouter, Ollama, other local servers and compatible hosted endpoints. Supply the model catalog and all four routes.
- [Provider documentation](docs/providers.md) covers names, defaults, custom files and the existing `--settings` flag alternative. There is no dedicated `--provider` flag.

### Changed

- Cache accounting supports explicit, automatic and disabled policies. Automatic caches use hit/miss input rates without invented TTLs or write premiums. Unknown counterfactual comparisons are reported separately from known observed costs.
- Model metadata can declare strength and image support. Provider allowlists use exact model identities, and the `[1m]` context hint is normalized without merging distinct versions.

### Upgrade

- Existing Anthropic users need no configuration change.
- Before selecting `deepseek` or `zai`, create its named router file. Use `{}` for built-in defaults. Other provider names require a complete profile.
- Set the selector before launching Claude Code. Project/local settings cannot redirect it.

### Limits

Routing stays within one configured endpoint. Subagents receive a model, not routed effort. Defaults are starting policies, not measured quality or savings guarantees. Positive z.ai cache hits remain unverified.

## 1.16.0 (2026-10-28)

Routing is now explainable after the fact, task notifications route as progress on the task they report on, and `cost` mode moves a hard task off Haiku. See [Routing decisions](docs/user-guide.md#routing-decisions) and [Changes during a task](https://github.com/alexei-led/claude-router/blob/v1.16.0/docs/user-guide.md#changes-during-a-task).

### Added

- Every routed turn records its routing decisions in `$.store` (`decisions:v1:<session id>`): the prompt's origin, the classifier's tier and activity with their shares, whether the turn counted as the running task, the tier, activity, route and reason chosen, and at the end the turn's tool bucket and how many of its replies were priced. No prompt, tool or path text. `/router decisions [n]` prints them. Each session keeps 60 rows; other sessions' records stay for 30 days, 20 at most. **Delete history** deletes them.
- Routed replies the usage record leaves out are counted by cause (no usage, no configured price, unknown cache lifetime, failed comparison) in the activity metrics. The Classifier tab's **ACROSS SESSIONS** block and `/router` show **Unpriced**. Before, such replies left no trace, and a session whose replies were all unpriced had no usage record.
- The band shows `effort only` beside the mode when `cost` or `quality` kept the cell's model and changed only its effort. The cost estimates price the same tokens on both routes, so such a change shows no difference there.
- The tool check behind activity agreement has two more buckets: `shell` for a Bash command that writes a file (a redirect, `tee`, `sed -i`, `perl -i`, `patch`, `git apply`), a candidate for code, docs or routine work, and `check` for a turn that only ran checks and reads. A review that ran the tests and an edit made through the shell no longer count as misses. Routing reads both as `ops`, as before.
- The `router decision` debug line names the prompt's origin.

### Changed

- The router reads where each prompt came from (`prompt.submit`'s origin). A task notification, an observer's report or a programmatic follow-up is now always progress on the running task. The classifier is asked about your last request, with the notification as the newest dialogue line, instead of about the notification's text. A cheaper route still waits for the checkpoint. After a resume, until you send a prompt, a notification is asked about as it reads.
- A cheaper route on the same task waits for a checkpoint that fits the work the route runs for, not only a passed test, build or lint run. Without a passed check, `ops` needs the last command to have succeeded with no edit or delegation since; `docs` needs a successful doc-only edit with no command beside it; `explore`, `plan` and `review` need a finished turn that changed, ran and delegated nothing and ended without a tool error. `code`, `debug` and a route with no activity still need the passed check. A check that failed, or ran in a form whose status is not its own (`npm test && git push`, `npm test > log`, `npm test | tail`, the background), blocks every one of these. The band's held reason now reads `… down after a checkpoint`.
- `cost` upgrades on balanced's bar: `modes.cost.policy.upgradeVotes` 3 → 2 and `upgradeBase` 0.85 → 0.75. With the old values the cache write of a cold stronger model raised the bar to about 0.92 from 60k tokens and 0.97 at 250k, so a cost turn on Haiku kept a task the classifier scored hard at 90% through any number of answers. Cost still moves down sooner than balanced. This spends more on hard tasks in cost mode; it is not tuned on outcomes.

### Known limitations

- The active goal a notification is judged against is held in memory, for the session: it is not kept across a resume or a plugin reload.
- A prompt is matched to its turn by the engine's order of events and by its text. A turn the router cannot match records origin `unknown` and routes as before.
- The classifier still reads text only. The tool calls, errors and edits of a turn reach the policy (the observed move, repeated-failure escalation, the checkpoint), not the classifier.
- A `shell` turn agrees with every activity that may produce it, so the agreement check cannot catch a cheap route on code written through the shell.

### Migration

- No `router.json` change is needed. To keep the old cost upgrade bar, set `"modes": { "cost": { "policy": { "upgradeVotes": 3, "upgradeBase": 0.85 } } }`.
- An activity stats record holding the new `shell` or `check` buckets reads as empty in an older version. Agreement from before 1.16 is not comparable with agreement after it.

## 1.15.0 (2026-10-22)

A routing mode trades cost against answer quality without new routes: `cost`, `balanced` (the default, unchanged) or `quality`. See [Routing modes](https://github.com/alexei-led/claude-router/blob/v1.15.0/docs/routing-modes.md).

### Added

- `cost` takes the route of the tier below when its model has a lower input price, else one effort level less; `quality` one effort level more, else the route of the tier above. `micro` turns and pins keep the configured route. `docs/routing-modes.md` lists the route of every classifier tier and activity in each mode.
- Choose the mode for this session with `/router mode cost|balanced|quality` (`/router mode default` clears it; a resume keeps it), for a project with `{ "mode": "cost" }` in `.claude/router.json`, or for the profile with `"mode"` in `router.json` or **Mode** on the Policy tab. A project file with any other key is ignored with a notice.
- `modes.cost.policy` and `modes.quality.policy` replace those `policy` fields while that mode is active. The built-in values are not tuned on this router.
- The band, the Now tab and `/router` show the mode and its source, such as `cost (session)`; the prompt footer names a mode other than balanced.
- The routing decision at the start of each turn writes one `router decision` line to Claude Code's debug log: mode, source, the classifier's tier, the tier and reason chosen, and the route. Moves later in the turn write none.

### Changed

- The router keeps the route a turn ran instead of rebuilding it from `router.json`. A mode change, or a route edited mid-session, now reaches the request through the usual checks, not on the next request.
- A cheaper route inside the same tier on the same task now waits for `minDwellRequests` and a passed check, as a move to a cheaper tier does.

### Fixed

- The switching cost of two routes that share a prompt cache (one model at two efforts, on an API key or a subscription) is now zero, as the configuration docs said. The estimate charged the new tokens of the next request as a switch cost, though either route writes them. A cheaper effort on the same model was therefore refused on any measured history. In `balanced` a tier switch between such routes, such as Opus at `medium` and at `xhigh`, now needs only the base support (`upgradeBase`, `downgradeMass`); before, the bar rose with that estimate, up to about 0.82 on a cold cache.

### Known limitations

- The Policy tab shows the base policy bars; in `cost` or `quality` the band shows the bar actually in use, such as `Jev 46% < 85%`.

### Migration

- `router.json` needs no change: without `mode` it runs `balanced`.
- Usage records are version 2 under the same `usage:v1:<session id>` keys, with the mode in each cell. Records from before read as `balanced`. A session of an older version reads a version 2 record as empty and never deletes it. Going back to 1.14 and resuming a session that 1.15 recorded replaces that session's record with a new one: its 1.15 days are lost.
- A project's `.claude/router.json` can choose the mode for anyone who runs Claude Code there, with no trust prompt. It cannot change routes, models or the classifier; keep it out of a repo you share if the choice is yours alone.

## 1.14.0 (2026-10-14)

Subagents now show which model each agent ran on, who picked it, and for which period. See [Understand usage and estimates](https://github.com/alexei-led/claude-router/blob/v1.14.0/docs/user-guide.md#understand-usage-and-estimates).

### Changed

- **SUBAGENTS** on the Usage tab follows the period row instead of summing every session since the last reset, and says its scope: `this session`, or `all projects` and the dates. Each agent is a square colored by the model it ran on, filled when the router moved it off Claude Code's pick. The routed types and the pass-throughs are one row each with agents, cost and the difference against Claude Code's pick, so a row no longer wraps; a row opens to its models. Each pass-through says why Claude Code picked the model.
- The band in a subagent's transcript names the agent's model and who picked it: `■ Haiku 5.5 · moved down by the router · Claude Code: Opus 5.5`, or `□ Opus 5.5 · Claude Code’s pick: the workflow sets it`.
- The Usage tab's scope line says `all projects` instead of `all sessions`: the records cover every project that uses this router install.
- Subagent records are kept by day and by model, version 2 under the same `subagents:v1:<session id>` keys. Records from before this version have no date or model: Session and All add them as one line.

### Added

- **SUBAGENTS** on the Now tab, once this session started a subagent: how many run now, the squares, and what routing saved on them.

## 1.13.0 (2026-10-13)

The Now tab shows this session and today instead of the last 30 replies, a window that matched no session, hour or day. See [Open the router pane](docs/user-guide.md#open-the-router-pane).

### Changed

- **SESSION** replaces **LAST 30 REPLIES**. Its strip colors every reply of the session by tier; past 48 cells, or on a narrow pane, pairs of cells merge and the strip says how many replies a cell holds. After a restart of Claude Code the strip starts again and says since when. Its heading gives since when, the routed replies and the route switches. The switches are the ones the Usage tab counts, so a pin is not one. The replies per tier and per activity follow.
- **Pin next** replaces the TIERS ladder: one button per tier with the classifier's support, `▶` on the tier that runs now. The tab is four rows shorter.

### Added

- **last switch** on the Now tab: when the route last changed, between which tiers, or between which routes inside a tier, and the activity. It includes the moves inside a turn that raise the `Model changed` toast.
- What routing saved or cost against your model this session, with the switch cache writes in it, and a **Usage** link that opens the Usage tab on Session.
- **TODAY**, once another session added to today: the same line for every session today, with a **Usage** link on Today.
- **WORTH A LOOK · today**: the Usage tab's first finding for today, from 20 replies, with its link to Routes or Policy.

## 1.12.0 (2026-10-13)

The Usage tab now shows any period, not only this session and the time since the last reset. See [Compare routing with no routing](docs/user-guide.md#compare-routing-with-no-routing).

### Added

- Periods on the Usage tab: Session, Today, 7d, 30d, Month and All. Press `p` for the next one; the choice is kept across sessions. Each session now keeps its routed usage by local calendar day in `usage:v1:<session id>`, for 400 days.
- A ledger that adds up in whole cents: your model, minus cheaper models, plus stronger models, plus switch cache writes, equals routed. A line under it gives replies, turns, input, cache hit and output.
- The period's cost by activity, model or tier (`g`), with each row opening to its routes or activities.
- The cost per hour, day or week, and **What if** (`c`): the period's tokens on each model alone.
- **Worth a look**, from 20 replies: the cell that carried most of the cost, switch writes that ate the saving, the cell that ran above your model. Each links to Routes or Policy. It never names a model to use.

### Changed

- **Delete history** replaces **Reset stats**. It asks once more, then deletes the usage, activity and subagent records of every session. To look at a shorter span, pick a period.
- The plan quota leaves the pane: Claude Code shows it in `/usage`. Claude's readings and **details** move to the Now tab. The session's tool **Agreement** moves to the Classifier tab.
- All adds the totals earlier versions kept without dates, with a note; the other periods start from the first dated day.

## 1.11.0 (2026-10-13)

Clef Omni joins Clef and Clef Flash as a third Cloudflare classifier. It costs less than Clef, and in Cloudflare's benchmarks it leads the Clef family on intent classification.

### Added

- Clef Omni (`clef-omni`), Cloudflare's 30B mixture-of-experts model (3B active) on Workers AI, as a built-in classifier. Select its row on the Classifier tab, or set `"classifier": "clef-omni"`. It takes the same `system-one` request and the same Cloudflare API token and account ID as Clef, with a 3,000 ms deadline. Cloudflare's list price is $0.15 per million input tokens, between Clef Flash ($0.038) and Clef ($0.24); output is free.
- The user guide compares the three Clef models on price and on Cloudflare's published benchmarks. No model wins every task.

Router sends Clef Omni text only, not images, audio or video. Clef Omni has no activity probe yet, so its Classifier tab row shows no accuracy or p95 latency. Router has not measured its routing quality, and its probabilities have not been compared with Jev's.

## 1.10.5 (2026-10-11)

The route now follows the task while it runs, for the tier and the activity, in both directions. Before, a turn was
routed once, from its prompt, and a continuation prompt could only keep the route. A team worker whose `/goal` brief
read as `ops` ran on Haiku · high and kept it for 100+ requests of coding. See
[Changes during a task](https://github.com/alexei-led/claude-router/blob/v1.10.5/docs/user-guide.md#changes-during-a-task).

### Added

- A turn whose own tool calls edit a code file moves at once to the tier's `code` route (`docs` for doc-only edits), shown as `↗ coding` with a toast. The tools are the evidence, so no classifier support is needed and the cache cost does not hold the move back; only the cash cap on a credits-billed model can, priced at the route the context fits. It only goes up and skips pinned turns and `activityRouting: off`.
- Classifier reviews inside a turn: every `policy.reviewEveryRequests` requests (default 4; `0` turns them off) the classifier is asked again in the background, with the turn's prompt and recent dialogue. A step never waits; the answer applies at the next step and can move the tier or the activity either way. Each review sends the classifier the same kind of text a new turn does.
- `policy.minDwellRequests` (default 8) and a checkpoint for cheaper routes on the running task: a downgrade or a cheaper activity waits for that many requests after the last model change and for the last test, build, lint or type-check command since then to pass. Until then the route stays: a tier shows `… down after a passed check` (reason `downgrade-held`), a held activity keeps the running one. A check is a test runner, type checker or linter, or a launcher running one (`npm test`, `go test`, `make lint`), alone or after `&&`; a piped check (`npm test | tail`), `;`, `|| true`, package names and paths do not count. A cheaper activity also needs `policy.downgradeMass` probability.

### Changed

- A downgrade lands on the cheapest tier the answer supports as a whole, not only on the chosen tier. A split answer (micro 0.63, low 0.3) on `high` now moves to `low` instead of staying until `micro` alone reaches 0.9, and a cold candidate can give way to a warm tier between it and the incumbent.
- A prompt the classifier scores as a continuation of the task no longer keeps the route by itself. It is decided like a review: up on the usual votes, down past the checkpoint. The `continuation` reason is gone. `policy.continuationMass` now only decides whether a prompt counts as the running task.

### Fixed

- Replies after an in-turn move are labelled with the activity they ran on, not the turn's first label; the classifier's answer stays as recorded for the stats.

The review interval, the dwell and the checkpoint are starting values, not tuned on data.

## 1.10.3 (2026-10-11)

### Fixed

- Activity stats kept across sessions (classifier vs tools, runs, activity moves) no longer lose counts when two sessions finish turns at the same moment, and a session that read them before **Reset stats** can no longer write them back. Each session now keeps its own `activity:stats:v1:<session id>` record, summed on read like the other counts. The single key earlier versions shared still counts until the next **Reset stats** deletes it. After running this version, 1.10.2 or earlier shows only the counts in that shared key.
- A one-turn pin is no longer lost when the turn is interrupted before its route is set, and a pin pressed again while a pinned turn chooses its model now serves the next turn.
- A subagent spawn keeps core's model when the router cannot read the settings, since they may limit the models through `availableModels`.
- An agent definition file that could not be read is read again at the next spawn of its type, instead of passing that type through for the rest of the session.
- The Now tab's **Why** line gives a sentence, not a raw key, for a turn routing did not choose, routing off, a model fallback by Claude Code, and an interrupted turn.
- The Classifier tab names the host a request actually reaches: user info before `@` in an endpoint is not shown as the host, and an endpoint on `[::1]` shows as this machine.
- `scripts/migrate-config.mjs` refuses to write through a symlink, writes the converted file beside `router.json` and renames it into place, and removes its backup after a failed write, so the next run starts clean.

## 1.10.2 (2026-10-11)

### Fixed

- Different npm test failures that share a runner header no longer trigger a false model escalation. Repeated-failure matching fingerprints the full normalized error output instead of its first 120 characters. Test names, case, whitespace, and numeric error values stay distinct; empty errors are ignored. Known source positions and runner timings remain comparable across retries.

## 1.10.1 (2026-10-11)

### Removed

- `shadow` mode, from both `activityRouting` and `subagentRouting`. Each now takes `off` or `on`. A `router.json` that still sets `"shadow"` is read as not setting the key, so the default, `on`, runs; the next save from the pane drops it. To keep the base routes, set `off`. `/router activities` takes `off` or `on`. Gone with it: the Shadow line on the Now tab, the `(shadow)` label on the band, the "if activity routing were on" estimate and the Shadow counts on the Usage and Classifier tabs, and the shadow section of SUBAGENTS.
- Counts kept across sessions drop their shadow figures and keep the rest. After running this version, 1.10.0 or earlier resets the activity counts kept across sessions.

## 1.10.0 (2026-10-10)

### Changed

- The pane has five tabs: Now, Routes, Policy, Classifier, Usage (`1`–`5`). The old Routing tab is split in two, and each tab now answers one question.
- **Routes** is one grid of tiers by activities. Each cell shows the model it runs: `·` for the tier's model, `°` for a built-in default, **●** for an unsaved edit. Select a cell to edit it. **remove** is now **Use tier model**, and **Restore default** puts a built-in override back. `5 distinct routes · 3 caches` now reads `3 prompt caches in use: one per model`, with what a cold cache costs.
- **Policy** writes each control as a sentence, such as `Going down  after 2 ▾ agreeing turns`, shows the default beside a changed value, and says when the credits cap has no effect.
- **Now** leads with the next turn's model and why. The letter row under the replies strip (`eeccoo…`) is gone; replies are counted per tier and per activity instead, such as `coding 12 · exploring 4`.
- **Classifier** compares the classifiers in one table (where the prompt goes, probe, p95 wait, status) and flags a deadline shorter than the real wait. The counts across sessions moved here from Usage.
- **Usage** opens with the answer, such as `Routing saved $1.84 (22%) this session vs Opus 5.5 · xhigh`. Claude's readings fold to one line behind **details**.

### Fixed

- The Now picture in the docs showed `0 switches` next to a strip with three tier changes.

## 1.9.0 (2026-10-10)

### Added

- Subagent routing, on by default (`subagentRouting`: `off`, `shadow`, `on`). A subagent gets one model when it starts and keeps it for every step: Haiku for exploration, Opus for clearly hard tasks, Sonnet for the rest. The router reads each agent's definition and routes it when it names no model, says `model: inherit`, or sets the new frontmatter key `modelRouting: auto`; an agent that pins a model keeps it. The built-in Explore runs on Haiku, and Plan and general-purpose are classified. Forks, Agent calls that name a model, teammates and workflow agents keep their model. `subagents.types` overrides the rule per agent type. The active classifier now also receives the description and prompt of each routed subagent, as it receives main-turn prompts; set `"subagentRouting": "off"` to stop that. The Usage tab's new **SUBAGENTS** section shows, per type, what routing cost against the model Claude Code would have used, and what passed through and why. A classified spawn waits up to 3 seconds for the classifier; `shadow` records without changing models or delaying a spawn. Checked on Claude Code 2.1.293 and 2.1.296; unverified on older builds. See [Subagent routing](docs/configuration.md#subagent-routing).

### Changed

- An effort-only move on Opus 5.5, Sonnet 5.5, Haiku 5.5 or Fable 5.1, such as Opus at `medium` to `high`, is no longer priced as a cache write. These models keep one prompt cache across efforts with an API key or a Claude subscription, so the policy stops holding back moves that cost nothing, and Routing vs your model stops counting them as off your cache. On Amazon Bedrock, Google Cloud, Microsoft Foundry, a custom `ANTHROPIC_BASE_URL` or with `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS`, each effort still has its own cache.

## 1.8.1 (2026-10-10)

### Changed

- The band names the activity with a verb in orange italic, `high  coding → Opus 5.5 · xhigh`, so it no longer reads as part of the model. `ops` reads `running`, `docs` reads `documenting`, and the rest end in `-ing`. The reasons and the switch toast use the same words: `↗ coding`, `↘ running`. In `shadow` the label stays dim.
- A space now follows the tier chip, so its background no longer runs into the next word.

## 1.8.0 (2026-10-10)

### Changed

- The band's second row now shows one thing: this session against your model, by name. For example, `session  saved $1.84 (22%) vs Opus 5.5 · xhigh  ·  64 replies  ·  cold-cache writes +$0.47`, or `extra $2.48 (×5.0) vs Haiku 5.5 · high` when routing cost more. The strip of recent replies, the switch count and the last reply's cache saving are gone from the band. The reply count drops first on a short row, then the cost part.
- Your model is the one `/model` selects now. Each routed reply is priced against every model in `router.json`, so after a `/model` change the band and the Usage tab show the whole session against the new model. The Usage tab adds `vs other models: Sonnet 5.5 extra $2.28 · Haiku 5.5 extra $6.19`. The totals kept across sessions still price each reply against the model selected when it ran.
- The first band row shows the switch cost, `switch cost ≈ $0.37`, next to the decision it explains. A classifier figure shows tenths when whole percents would read as equal: `Jev 81.0% < 81.4%`, not `81% < 81%`. `cache` now reads `cache hit`.
- The words are plainer. `tax` is now **switch cost**, `cache saved` and **Cache read benefit** are now **cache hits saved**, and `vs your model −5% (−$0.89, list prices)` is now `saved $0.89 (5%) vs <model>`.

## 1.7.4 (2026-10-10)

### Fixed

- Routing turned off while a turn's record is being saved ends the escalation watch, as it already did for the rest of the turn. Before, a switch of routing off and back on during that last step could start the watch again for the turn's cheaper move. Routing itself is unchanged.

## 1.7.3 (2026-10-10)

### Fixed

- Turning routing off while a turn runs ends the watch behind **Escalations**, even when routing is back on by the time the turn finishes. Before, that turn could start the watch again for its cheaper activity move, and a later escalation counted against it. Routing itself is unchanged.

## 1.7.2 (2026-10-10)

### Fixed

- A Manual turn ends the watch behind **Escalations** (ACROSS SESSIONS). A turn that moved to a cheaper activity route and finished after routing was turned off mid-turn could count a later escalation against that move.

### Added

- More live evidence in `experiments/mod-router/results/activity-live-acceptance.json`: the Sonnet → Haiku → Sonnet → Opus chain with tool calls, Sonnet and Opus thinking blocks after a Haiku detour, and the `shadow` would-route line, with no API errors.

## 1.7.1 (2026-10-10)

Readouts the activity routing plan asked for, and a record of the live checks behind 1.7.0.

### Added

- The Now tab's **Why** line names the activity cell when activity routing is on and the activity moved the route or the route is an override: `code at low runs on Sonnet 5.5 · high`. Tier moves, holds and refused moves keep their reason.
- The Usage tab's **ACTIVITY** table adds `est. cost`, the list price of each activity's replies (the same estimate as Routing vs your model, shown only when every reply was priced), and `mostly on`, the route most of its replies used. A narrow pane drops these columns first.
- **ACROSS SESSIONS** adds **Escalations** (`after a cheaper activity move: 1 in 12 moves`) and **Latency** (`Jev p95 ≤ 350 ms · 20 turns`, the active classifier), each only when there is data. Each session keeps its own record, merged when the pane reads it.
- The Classifier tab shows each classifier's last checked-in activity probe under its row, such as `activity probe 70/70 · p95 299 ms · Oct 10`, when the configured model is the one that was probed.
- `experiments/mod-router/results/activity-live-acceptance.json`: four live Claude Code 2.1.296 sessions in agterm across Haiku, Sonnet and Opus with tool calls, `shadow` and `on`, and Opus thinking blocks intact after a Haiku detour, with no API errors.

### Changed

- Activity moves refused by an escalation hold or the credits cap now count as refused, in the session's **Switches** line (`· 2 refused`) and in **Activity moves** across sessions. Before, only moves that did not pay back were counted.
- A probe run without a single usable activity answer no longer replaces the checked-in result.

### Upgrade notes

- 1.7.0 keeps reading `activity:stats:v1` after a downgrade. It does not read the new `activity:metrics:v1:*` records, so the Escalations and Latency lines are not shown on 1.7.0.

## 1.7.0 (2026-10-10)

Activity routing is now on by default, with a new default matrix that uses Opus, Sonnet and Haiku. The Usage tab shows what routing cost against running every reply on your own model. The band has one routing on/off control.

### Changed

- Activity routing is on by default. At `low`, `code`, `debug`, `plan` and `review` run on Sonnet 5.5 at `high`; at `medium`, `ops` runs on Haiku 5.5 at `high`. Every other cell, and every turn without an activity, uses the base route, which is unchanged: `micro` Haiku 5.5 · `medium`, `low` Haiku 5.5 · `high`, `medium` Opus 5.5 · `medium`, `high` Opus 5.5 · `xhigh`. 1.6's Sonnet 5.5 · `medium` cells for `docs`, `explore` and `ops` are gone. [Activity routing](https://github.com/alexei-led/claude-router/blob/v1.7.0/docs/activity-routing.md) gives the reason for each cell, from Anthropic's model cards and a list-price replay of real sessions; it does not measure answer quality.
- Haiku 5.5 is priced at 5x on every rate above 100,000 prompt tokens, as Anthropic lists it. Switch-tax estimates and comparisons for Haiku routes rise there, and a decision near its bar can change: for example, an effort-only `micro` → `low` upgrade at 400K tokens now waits. The new model field `longContext` (`above`, `multiplier`, or `null`) holds it.
- The band has one routing control at a time. While routing is on, **Turn off** sits on the hover row next to the pins. While it is off, the first line reads `○ Routing off [ Turn on ] · every turn uses <model>`, and **Turn on** stays at any width. The pane header is one radio pair, `ROUTING [ ◉ on ] [ ○ off ]`; its hotkeys `o` and `f`, and the `/router` commands, are unchanged.
- The Now tab's **Replies** count and the two-row band count a switch as a change of model or effort, so a move from Sonnet to Haiku inside `low` counts.
- Wording: "base route" replaces "tier route", the Usage tab's "Lateral" line is now **Activity moves**, and **Reset activity stats** is now **Reset stats**, which also clears routing vs your model.

### Added

- **Routing vs your model**, the Usage tab's first section: routed replies against the same tokens on your model (the session's model and effort before routing), for this session and since the last reset, at configured list prices. The difference splits into cheaper models, stronger than yours, and cache writes from switches. It reads `too early` under 10 routed replies. It is an estimate, not a bill: output length is held the same, on a Claude plan it stands for quota, and answer quality is not measured. The two-row band shows the session figure, such as `vs your model −22% (−$1.84, list prices)`, and `/router` without a pane prints one line with it.
- **Activity threshold** (`policy.activityMass`) on the Routing tab under **POLICY**. Every activity-routing setting is now editable in the pane: the mode, each cell's model and effort, adding or removing a cell, and the threshold.
- The Routing tab leads **ACTIVITIES** with the mode, and **OVERRIDES** says whether the overrides are in use and, if not, why.
- [Activity routing](https://github.com/alexei-led/claude-router/blob/v1.7.0/docs/activity-routing.md): what it does, the default matrix with its reasons, how to change any cell in `router.json` or the pane, and the limits of the estimates.

### Fixed

- When routing is unavailable (an old Claude Code, v0.8 gateway settings, an invalid `router.json`), the pane header and `/router` say so with the reason instead of offering on and off.
- When the routed model is not available, the fallback no longer takes another activity's cell: a session limited to Sonnet keeps its session effort on such a turn instead of running Sonnet · `high` labelled `code`.

### Upgrade notes

- A `router.json` without `activityRouting` now runs `on`. 1.6 removed the key when you chose its default, `shadow`, so if you chose `shadow` in 1.6, run `/router activities shadow` again.
- An activity override that sets only `model` or only `effort` takes the other field from 1.7's built-in cell, or from the base route where 1.7 has none (`explore` and `docs` at `medium`, `docs` at `low`). Write both fields to keep a 1.6 Sonnet · `medium` cell.
- A session started on Sonnet 5.5 starts with routing on, because Sonnet runs the `code` cell at `low`. To stay on Sonnet, use `/model` or `/router off`.
- If your `router.json` points the `haiku` alias at another model by setting only `id`, add `"longContext": null`, or it inherits the 5x surcharge.
- 1.6 does not read `models.<alias>.longContext`; remove it before downgrading.

## 1.6.1 (2026-10-10)

### Added

- The **Shadow** line on the Usage tab now estimates what the turns `on` would route differently would cost on their next request, as a range at the configured list prices in `router.json`, such as `est. −$0.300 … −$0.120 at list prices`. It is an estimate, not a measured saving.
- **ACROSS SESSIONS** on the Usage tab shows the activity counts kept since the last reset: labelled turns, tool agreement overall and on `code`, `ops` and `explore` turns, the two most frequent mismatches, lateral switches taken and refused, and the shadow readout with its estimate. `/router` without a UI surface prints the agreement across sessions. **Reset activity stats** clears it too.

### Changed

- Tool agreement counts a turn that only ran read-only commands, such as `git status`, as agreeing with `ops`. It used to count as a mismatch, which understated agreement on `ops`. Counts already stored are not recomputed.

### Upgrade notes

- Downgrading to 1.6.0 resets the activity counts kept across sessions: 1.6.0 does not read the shadow estimate 1.6.1 stores.

## 1.6.0 (2026-10-10)

The classifier now also names the turn's **activity**: what the turn produces (`code`, `debug`, `explore`, `plan`, `review`, `ops`, `docs`, or `uncertain`). The route can then depend on tier and activity, so a `low` coding turn can run on Sonnet 5.5 while a `low` git turn stays on Haiku 5.5. Routing does not change until you opt in.

### Added

- Activity routing, `activityRouting` in `router.json`: `off`, `shadow` (the default), or `on`. `shadow` asks for the activity, shows it, records stats, and works out what `on` would run; the tier route still runs. `on` applies the activity overrides. Switch with `/router activities on|shadow|off` or the mode selector on the Routing tab.
- Default activity overrides on top of the unchanged tier routes: at `low`, `code`, `debug`, `plan`, `review` and `docs` run on Sonnet 5.5 at `medium`; at `medium`, `ops`, `explore` and `docs` run on Sonnet 5.5 at `medium`. Every other cell uses its tier's route. Override any cell, per field, under `activities.<activity>.<tier>`.
- `policy.activityMass` (0.6): the probability an activity needs to apply.
- Switching between routes of one tier compares routes, not labels: a move to a stronger route needs the classifier's support, a move to a cheaper one must pay back its cache write, and both pass the cash gate. A continuation may move the activity only to a stronger route. Escalation keeps the activity and skips tiers whose route is no stronger.
- The band shows the activity between the tier and the model, `(shadow)` while in shadow, and the reasons `↗ code`, `↘ ops`, `… ops: not worth a switch`. The toast names the activity of an activity move.
- Pane: **Now** has **Activity** and **Route** lines and a letter row under **Replies**; **Routing** has the **ACTIVITIES** matrix and an **OVERRIDES** editor that joins the routing draft; **Usage** has **ACTIVITY · this session**, switches by tier and by activity, tool **Agreement**, the **Shadow** line, and **Reset activity stats**.
- Tool agreement: each finished turn is labelled from its tool calls (edits, Bash, reads, none), locally and without storing any text, and compared with the classifier's activity. Counts are kept per session and across sessions.
- `scripts/probe-activity.mjs` and a 70-prompt synthetic probe set. Clef and Clef Flash each answered 69 of 70 against the live API (p50 444 and 470 ms). Jev, OpenAI and Ollama have no probe result yet.

### Changed

- Before the first measured reply of a history (session start, `/clear`, compaction, rewind), an upgrade or downgrade needs one classifier answer that clears its bar instead of a streak of votes. A session started on the wrong tier now moves on turn 1.
- Jev, Clef and Clef Flash get the activity as one more question in the same request, and OpenAI as a second question. Ollama asks it in a second request inside the same deadline, only when at least 300 ms remain. With `off`, the requests are the same as in 1.5. A missing or malformed activity answer never costs the tier answer and never counts as a classifier failure.

### Upgrade notes

- Nothing routes differently after the upgrade: `shadow` runs the tier routes, as 1.5 did.
- With `shadow` or `on`, every classified turn sends the activity question too. Set `"activityRouting": "off"` to send exactly what 1.5 sent.
- 1.5 rejects `activities`, `activityRouting` and `policy.activityMass`. Remove them from `router.json` before downgrading.

## 1.5.1 (2026-10-09)

### Changed

- The band and pane name the mode **Routing on** and **Routing off**, not Auto and Manual. The footer reads `routing off`. The commands `/router auto` and `/router off` are unchanged.
- In the pane, the mode buttons use the hotkeys `o` (Routing on) and `f` (Routing off). They were `a` and `m`.
- A fresh session on a model no tier routes to starts with routing off, and the band says why: `Sonnet 5.5 is not a routing tier`. The note stays until the mode changes.
- The **Routing off** button sits on the band line while routing is on. It was reachable only on hover.
- The model-change toast reads `Model changed: old → new · reason`.
- The band uses the design prototype's colors: tier chips, filled buttons, an accent color while a turn is classified. Yellow is reserved for warnings.

## 1.5.0 (2026-10-08)

Two classifiers are new: OpenAI and a local Ollama model. Jev stays the default, and nothing changes until you select one of the new classifiers.

### Added

- OpenAI classifier: `gpt-6-luna` through OpenAI's Decisions API. Save an OpenAI API key with `/plugin configure router`, then select the OpenAI row on the Classifier tab. The prompt text goes to OpenAI. This path has not been run against a live key yet.
- Ollama classifier: a local model that needs no key. The prompt text stays on your machine. Checked with Ollama 0.35.1 and `qwen3.5:9b`.
- `classifiers.<id>.api` selects the wire protocol: `system-one`, `openai-decisions`, or `ollama`. An entry without `api` keeps `system-one`. `keyOption: null` means the classifier needs no key.

### Changed

- The Classifier tab's deadline choices include 5,000 ms, the default for Ollama.

## 1.4.1 (2026-10-08)

### Fixed

- Installing or updating the plugin no longer downloads the development tools (Biome, TypeScript; about 85 MB per version) into the plugin cache. Router has no runtime dependencies. Claude Code removes old cached versions, and their downloaded tools, 14 days after an update.

## 1.4.0 (2026-10-08)

### Changed

- `low` is now Haiku 5.5 at `high` effort (was Sonnet 5.5 on the session effort), and `micro` Haiku 5.5 at `medium` (was `low`). On Anthropic's OSWorld 2.1 effort chart, Haiku 5.5 at `high` scored above Sonnet 5.5 at `low`, and at `xhigh` near Sonnet at `medium`, for a fraction of the cost per attempt; OSWorld is computer use, not coding.
- `medium` and `high` stay Opus 5.5 at `medium` and `xhigh`. Opus 5.5 at `medium` matched or beat Sonnet 5.5 at `xhigh` at 25 to 50% lower cost per task on Terminal-Bench 4.0, FrontierCode v1.1, and CursorBench 4.0 (anthropic.com/claude-sonnet-5-5).
- No default tier keeps the session effort now. The `sonnet` alias stays. To restore the 1.3 ladder, add to `router.json`: `"routes": { "low": { "model": "sonnet", "effort": null }, "micro": { "model": "haiku", "effort": "low" } }`.
- A new session starts in Auto when its model is the model of any configured tier, not only the baseline's, and in Manual otherwise. A saved mode still wins on resume, `/model` still enters Manual, and `/clear` still starts Auto.

### Upgrade notes

- A session started on Sonnet 5.5, as the 1.3 guides suggested, now starts in Manual, because no default tier routes to Sonnet. Start on Opus 5.5 or Haiku 5.5, run `/router auto`, or restore the 1.3 ladder above.
- A `routes.low` entry in `router.json` without an `effort` used to keep the session effort, because the 1.3 default named none. It now takes the new default, `high`. Add `"effort": null` to that entry to keep the session effort.

### Fixed

- The start mode was decided by whichever ran first, the band or session start. When the band drew first, a session on a model no tier routes to could start in Auto.

## 1.3.2 (2026-10-08)

### Fixed

- The band and the pane's **Served** row now call a reply a fallback by the same rule routing uses: the requested model, or its one mapped dated snapshot (Haiku 4.5). Before, they accepted any dated suffix of the requested model, so a reply that routing treated as an engine substitution could show no **fallback**.
- Pressing **?** in the pane or **2 rows** on the band twice before the next redraw now toggles twice. The second press used to repeat the first.

### Internal

- Module names drop the historical `native-` and `jev` prefixes: `lib/classifier-contract.mjs`, `classifier-client.mjs` (class `ClassifierClient`), `route.mjs`, `cost.mjs`, `panel.mjs`, `band.mjs`, `display.mjs` and `facts.mjs`. The hook entry stays `hooks/native-router.mjs`; option names, state keys and the pane id are unchanged.
- Pure logic moved out of the hooks module into `lib/config-file.mjs` and `lib/view.mjs`, with tests. The hook tests are split by area, and lint is stricter, with complexity limits.
- `npm run typecheck` runs `tsc` on `lib/` in CI and in the pre-push hook. TypeScript is a dev dependency for this check only.

## 1.3.1 (2026-10-08)

### Changed

- `micro` is now Haiku 5.5 at `low` effort (was Haiku 4.5 with no effort setting). The `haiku` alias is `claude-haiku-5-5` with a 1,000,000-token window, all five effort levels, and list prices of 0.1 / 0.5 / 0.01 USD per million tokens. Those prices hold for prompts up to 100,000 tokens and are higher above, so estimates run low there.
- To keep Haiku 4.5, set `models.haiku` to `claude-haiku-4-5` with `"efforts": []`, a 200,000-token window, and 1 / 5 / 0.1 prices, and set `routes.micro.effort` to `null`.

## 1.3.0 (2026-10-06)

### Changed

- The pane's settings follow one rule per tab. **Routing** (was Tiers, now with the policy controls) edits routes and policy as one draft with one **Save** (`s`) and **Discard** (`d`). **Classifier** (was the classifier part of Tuning) writes a row or a deadline at once.
- Unsaved routing changes show on every tab: the tab reads **Routing ●**, and the status bar lists the `router.json` lines **Save** will write. The draft stays when you change tab or close the pane, and a new session drops it.
- **Undo** (`u`) puts back the settings the last pane write changed, from any tab: a classifier, a deadline, or a routing save. It writes back what `router.json` held before that write, so a hand edit elsewhere in the file stays. It no longer goes away when you change tab.
- **Reset policy to defaults** joins **Reset routes to defaults**. A policy value equal to its default is removed from `router.json`, as routes and deadlines already were.
- Notices sit in the status bar: green for a write or an undo, red for a refused write. In Manual the pin buttons give way to "Pins need Auto". **Manual: keep /model** is now **Manual**.

### Fixed

- The pane opened with the notice from the last press before it was closed. It now opens without one; the last write keeps its **Undo**.

## 1.2.0 (2026-10-05)

### Added

- Choose the classifier: Jev on typesafe.ai (the default), or Cloudflare's Clef and Clef Flash on Workers AI. Save the Cloudflare API token and account ID in `/plugin configure router`, then select the classifier's row on the Tuning tab. The choice is saved at once, with **Undo**. Only the active classifier is asked.
- The Tuning tab opens with the classifier section: each classifier's service and credentials state, the missing setting by name (`no API token`) with **Set up**, the active classifier's deadline and health, the host that receives the prompt text, and what each classifier needs.
- `router.json` can add a classifier for another service that speaks the same API. Its key and endpoint settings reuse the plugin's three options.
- `scripts/probe-classifier.mjs` sends the router's real request to one classifier and prints the status, latency, and answer.

### Changed

- Classifier settings moved from `jev` to `classifiers.<id>`, and `classifier` names the active one. Each classifier has its own deadline (Jev 1,500 ms, Clef and Clef Flash 3,000 ms), failure count, and pause. A turn being classified when you switch finishes with its own classifier.
- The band and pane name the active classifier and the missing setting: `⚠ Jev: no API key`, `⚠ Clef: no account ID`. On a narrow band the warning and **Set up** come first. **Set key** is now **Set up**.
- A classifier endpoint must use `https`, or `http` on localhost.

### Upgrade

1. If your `router.json` has a `jev` section, run `node scripts/migrate-config.mjs ~/.claude/router.json` from the installed plugin directory after you update. Until then routing stays off and the band reads `Router unavailable`. The command keeps an exact-byte `router.json.v1.1.backup`. A file without `jev`, or no file at all, needs nothing.

## 1.1.1 (2026-10-05)

### Fixed

- The credits cap now also guards downgrades and failure escalations. It checked only upgrades, so a downgrade or an escalation could start with a cold cache write above `policy.cashCapUsd` on a `credits` model. A blocked switch now stays on the current tier, or moves to the strongest `plan` tier above it. Default routes use `plan` models and are not affected.

## 1.1.0 (2026-10-05)

### Added

- The status band is redrawn as **Router**: a tier meter, the route, a one-word reason, classifier support, and context and cache, fitted to the band's width. It offers **Auto**, **Set key**, and pin cancel in place. Hover reveals tier pins, Manual, and an optional second row with recent replies by tier.
- A model change between turns raises a toast; a pin or an effort-only change does not. The spinner says `Choosing model` while the classifier runs. The prompt footer shows `router off` in Manual mode.
- The router pane has four tabs: Now, Tiers, Tuning, and Usage. Now shows the classifier's support for each tier next to its pin button, and the last 30 replies colored by tier.
- The Tiers tab edits each tier's model and effort and the baseline tier. It shows the `router.json` diff and how the policy prices each step up before you save. A route can set `"effort": null` to keep the session effort.
- The Tuning tab adds the credits cap.
- The user guide and README show the band and pane, drawn from the render code with `npm run docs:images`.

### Changed

- The `medium` tier defaults to Opus 5.5 at `medium` effort (was Sonnet 5.5 at `xhigh`), for a speed and cost balance. A `routes.medium` entry in `router.json` still overrides it.
- The plugin is named Router. Jev is named only where it explains a reading or a failure, so other classifiers can follow. The plugin ID is unchanged.
- `/router` takes `auto`, `off`, or `pin <tier>`. `status` and `setup` are removed: without a UI surface, `/router` prints the status, and **Set key** in the band or pane opens the secure key dialog.
- A failed save in the pane names the invalid setting instead of a generic error.

### Fixed

- `/router setup` failed with "no command.run hook answered it". Claude Code refuses `$.command.run` inside a `command.run` hook, so the key dialog now opens from a timer.
- The input trend scales from the lowest to the highest reading. Before, similar large readings drew as one solid bar.
- The band yields to surveys and no longer shows the main conversation's tier in a subagent transcript.
- Leftover v0.8 gateway settings are listed in the pane, not only in text status.

## 1.0.0 (2026-10-05)

### Changed

- Model routing now runs as a Claude Code Mod. It changes only `model` and `effort` on the main conversation. Claude Code sends Anthropic requests and handles streaming, tools, credentials, and usage. Subagent model choices pass through unchanged.
- Removed the gateway process, local proxy endpoint, gateway launcher hooks, status-line script, and gateway-only skills from the plugin package. The Mod needs no Node runtime service or router-specific Claude settings.
- Added an integrated status band and `/router` pane. It shows response usage, route reasons, configured-price comparisons, controls, one-turn pins, secure Jev key setup, and three tuning controls.
- Replaced gateway configuration with optional profile `router.json` settings. Added a backup-first migration command for v0.8 configuration files.
- The UI reports Claude's native cost reading and labels model-price comparisons as estimates. It does not claim measured savings or keep a second cost ledger.

### Migration

- The plugin ID stays `router@alexei-led-claude-router`. Marketplace installs with auto-update receive 1.0.0 at the next start; `claude plugin update router@alexei-led-claude-router` updates now. Keep the plugin enabled.
- Before the first 1.0.0 session, remove what 0.8 `/router:setup` wrote to `settings.json`: `model: "jev-router[1m]"`, the `jev-router[1m]` row in `modelPicker.options`, `env.ANTHROPIC_BASE_URL` set to `http://127.0.0.1:43170`, `env.CLAUDE_CODE_GATEWAY_HINT_HEADERS`, `env.ENABLE_TOOL_SEARCH` if setup added it, and a `statusLine` that runs the router's `scripts/statusline.mjs`. Until then, requests go to a gateway that 1.0.0 no longer starts, and the band reads `v0.8 gateway settings remain`.
- Run `node scripts/migrate-config.mjs /path/to/router.json` from the plugin directory for an existing 0.8 `router.json`. It keeps an exact-byte `.v0.8.backup` and converts supported route, model, cache and policy settings.
- Start Claude Code on the full baseline model, for example `claude-sonnet-5-5`. A `/model` choice enters Manual mode; `/router auto` resumes routing. Manual mode follows the session: `/clear` starts Auto, `/resume` restores the resumed session's mode.
- The Mod requires Claude Code 2.1.289 or newer.

## 0.8.0 (2026-10-01)

### Changed

- **Sonnet 5.5 replaces Sonnet 5.** The `sonnet` model is now
  `claude-sonnet-5-5`, at the same prices. A live probe through Claude Code
  2.1.286 shows it takes all five effort levels and all three request
  features, so the gateway no longer adapts its history.
- **`medium` runs on Sonnet 5.5 at `xhigh`**, not on Opus 5.5 at `high`.
  `/router:medium` changes with it. `high` stays Opus 5.5 at `xhigh`. From
  2026-09-23 to 2026-10-01, 15 of 16 escalations from Sonnet moved the
  session onto Opus for good, at about $31.6 of cold cache writes; most were
  triggered by environment or hook errors, not by the model. An escalation
  from `low` now stays on Sonnet.

### Upgrade

- If your `router.json` sets `models.sonnet.id` to `claude-sonnet-5`, also
  set `"features": ["mid-conversation-system"]`. The new default lists all
  three features, and Sonnet 5 answers the other two with 400.
- To keep the old `medium`, set
  `"routes": { "medium": { "model": "opus", "effort": "high" } }` and change
  `skills/medium/SKILL.md` to match.

## 0.7.2 (2026-09-25)

### Fixed

- `router.json` accepted a `policy.downgradePivotUsd` of 0 and a
  `policy.downgradeSlope` that is not a number. A zero pivot made the
  downgrade bar `NaN` whenever a switch cost nothing, and then no downgrade
  ever passed. Both values now stop a new gateway from starting, as the
  upgrade keys already did; `/router:status` names the field.

### Changed

- The downgrade bar counts what a cheaper model saves, not only its cache
  write. The tax used to count the input of the next request alone. It now
  nets the output and cache-read savings of the next
  `policy.downgradeHorizonTurns` turns (default 5). From a warm Opus at
  `xhigh` to a cold Sonnet, with 104k of context and 4k of output, the bar
  drops from 0.935 to 0.922 (1-hour TTL). It never goes below 0.90. A model
  without an `output` price keeps the input-only tax.

## 0.7.1 (2026-09-24)

### Fixed

- A downgrade paid no attention to its own cost. The switching policy
  checked confidence and vote count for a lower tier, never the price of
  getting there: a candidate whose cache was cold next to a warm incumbent
  could downgrade into a full cache write bigger than what the smaller
  model saved. The downgrade bar now grows with the switching tax the same
  way the upgrade bar does: `0.90 + 0.08 × tax / (tax + $0.50)`, up to
  0.98. A downgrade to an already-warm candidate is unaffected.

## 0.7.0 (2026-09-24)

### Upgrade requirements

- **Jev advises again.** Current Claude Code (2.1.x) sends hook output as a
  `system` message after your prompt. The router read only the last message,
  found no prompt, and never asked Jev: each new turn logged `no-advice` and
  stayed on its route. Now Jev sees each prompt, so routes change again:
  expect `upgrade`, `downgrade` and `continuation` reasons in the status line.
- **The gateway adapts the history for Sonnet and Haiku.** Claude Code builds
  each request for Opus. For a model without a request feature, the gateway
  now removes it, as Claude Code does after a 400: Sonnet and Haiku lose
  `tool_addition`/`tool_removal` blocks and per-turn control (the beta and the
  `output_config` on messages); Haiku also gets each `system` message as a
  `<system-reminder>` in the user message. A model that you add in
  `router.json` without `features` gets all three removed.
- **`high` runs at `xhigh` again.** On Opus, the per-turn effort that Claude
  Code puts on messages overrides the request's effort, so `medium` and `high`
  both ran at your session effort. A route with its own effort now sets it on
  the messages too.
- **`/router:micro` pins again.** Claude Code 2.1.x ignores `model: haiku` in the
  skill and sends the turn to the alias; the gateway now reads the command and
  serves the turn on `micro`, reason `pinned`. The next prompt goes back to Jev
  from the route before the pin.
- **`router.json` is strict.** An unknown key (for example a typo such as
  `routs`), a forbidden key (`__proto__`, `constructor`, `prototype`), a
  section that is not an object, or a number out of range now stops a new
  gateway from starting. The error names the file and the field, never the
  value. A gateway that already runs keeps serving. If no gateway runs, every
  request fails to connect until you fix the file. The SessionStart hook
  prints the error; the prompt hook is quiet. `/router:status` shows it too.
- **`ROUTER_CONFIG` counts only under `~/.claude/`.** The home directory comes
  from your OS user account, not from `$HOME`. A user with no account entry
  (some containers) has no trusted home: the gateway then ignores
  `router.json` and runs on the defaults, with a warning. A path elsewhere is
  ignored, with a warning. Move the file under `~/.claude/`: the hooks and the
  status line pass no flags, so `--config` works only for a gateway that you
  start by hand.
- **`ROUTER_FORCE_TIER` is gone.** Use `scripts/gateway.mjs --force-tier <tier>`.
- **A request with an `Origin` header gets 403.** Claude Code sends none. A
  browser page, also one on another loopback port, cannot use the gateway.
- **Jev receives less text.** The prompt is capped at `context.maxTextChars`
  (1,200 by default), like each earlier turn. A longer text keeps its start
  and its end. The current message is no longer also the last earlier turn.

### Added

- `--config <path>` on `scripts/gateway.mjs`, `scripts/ensure-gateway.mjs` and
  `scripts/status.mjs`, and `--force-tier <tier>` on `scripts/gateway.mjs`.
- `decisions.jsonl`: `model` and `effort` on each decision line, `effort` on
  each `observed` line, a `failed` line for a routed turn that Anthropic
  answered with an error, and a `reason: error` line when routing fails.
- `test/fixtures/effort-support.json`: the effort levels each default model
  accepts, from a probe against the real API. A test pins the defaults to it.
- `models.<alias>.features` and `test/fixtures/model-features.json`: the request
  features each model accepts, from a live probe; a test pins the defaults.

### Changed

- The hook sends a stop signal only to a pid that runs `scripts/gateway.mjs`.
- `Retry-After` from Jev is also read as an HTTP date.
- The status line keeps working when `router.json` fails to load, and
  `/router:status` names the error in one line.

### Fixed

- A `system` message after the prompt (hook output, tool additions) hid the
  prompt, a tool result and a resent request from the router. Jev was not
  asked, a tool continuation looked like a new turn, and a request that Claude
  Code resent after a 400 was decided again.
- The first Haiku turn of a session failed with `400 role 'system' is not
supported on this model`, and a later one made Claude Code flatten the
  history for the rest of the session: Opus then lost its features, and the
  router saw a shorter history and reset its votes. Sonnet answered the first
  turn with two 400s before Claude Code retried without the features.
- `/router:micro` did not switch the model with Claude Code 2.1.x.
- A project's `.claude/settings.json` could point the shared gateway at its own
  `router.json` (and so its own Jev endpoint) through `ROUTER_CONFIG`, while
  the hook passed the real Jev key to that gateway.
- `routes.<tier>.model: "constructor"` passed the model check; a merge key such
  as `constructor` reached the prototype chain.
- `policy.upgradePivotUsd: 0` silently stopped upgrades, and an infinite
  `policy.cashCapUsd` turned off the cold-write guard.
- A side request (title, classifier, compaction) on a session cleared its
  pending tool wait, so the gateway could exit under an open permission
  prompt. This needs the request-class header that `/router:setup` turns on
  (`CLAUDE_CODE_GATEWAY_HINT_HEADERS`); without it the gateway cannot tell a
  side request from a turn and keeps the old behavior.
