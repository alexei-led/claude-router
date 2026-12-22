# Fork and effort check

Research spike for the cache release (2026-12-16). Nothing here ships: no change in `lib/` or `hooks/`.
Everything ran against a loopback fake Anthropic API with synthetic credentials. Nothing was billed.

Measured on Claude Code **2.1.348**. `MIN_CLAUDE_CODE` is 2.1.332; no run here was on the floor build (see "Not done").

## Files

| File | What it is |
| --- | --- |
| `capture.mjs` | Starts a fake Messages API, runs a real `claude -p` against it, prints one summary line per request. `--out dir` keeps full bodies. |
| `mod/` | A probe Mod (not Router). `/fp [effort]` runs one `$.model.fork`; `PROBE_EFFORTS='["low","high"]'` sets the effort of each `turn.step` in order, as Router's own `turn.step` rewrite does. |
| `mod/test/fork.test.ts` | Engine test for `$.model.fork` with the model stubbed. |

## Reproduce

```sh
node experiments/fork-effort-check/capture.mjs <scenario> [--out dir]
BRIEF=1 node experiments/fork-effort-check/capture.mjs between-turns-step      # one JSON line per request
claude plugin test experiments/fork-effort-check/mod                           # the engine test
```

Scenarios: `between-turns-cli`, `between-turns-step`, `tool-loop`, `tool-loop-then-turn`, `fork-first`, `fork-plain`,
`fork-effort-same`, `fork-effort-other`, `fork-after-tool`. Environment switches:

| Variable | Values |
| --- | --- |
| `PROBE_AUTH` | `api-key` (default), `token` (`ANTHROPIC_AUTH_TOKEN`), `oauth` (`CLAUDE_CODE_OAUTH_TOKEN`, the plan-like path) |
| `PROBE_BASE` | `loopback` (default: `ANTHROPIC_BASE_URL` is a local URL), `firstparty-http` (base URL `http://api.anthropic.com` through the local proxy), `unset` (no `ANTHROPIC_BASE_URL`: HTTPS to `api.anthropic.com` through a local CONNECT proxy and a throwaway CA, so the client believes it talks to Anthropic), `bedrock` (request shape only) |
| `PROBE_MODEL` | model id sent, default `claude-opus-5-6` |
| `PROBE_EXTRA` | JSON of extra environment, such as `{"CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS":"1"}` |

The proxy refuses every CONNECT target except `api.anthropic.com:443`, which it answers itself, so a honored proxy
variable keeps all traffic on the machine. `unset` mode relies on Claude Code honoring `HTTPS_PROXY`; every run in it
reached the fake server (`host` is `api.anthropic.com` in the captured requests).

## A. `$.model.fork`

### A1. Can an engine test call it with the model stubbed?

Yes, but it tests Router's handling of a result, not the engine's fork.

- The test kit's `$` has these nouns only: `tool, command, config, telemetry, prompt, skill, attribution, vcs, agent, session,
  turn, ui, classic`. A test cannot call `$.model.fork` itself. A plugin hook calls it, and the test answers the event.
- `on('model.fork', (_$, e) => ({ value: { isAnswered: false, reason: 'nothing-to-fork', usage } }))` stands for the
  engine. The hook receives exactly what the plugin passed (`{ prompt, effort? }`), and nothing is sent.
- With no stub the call fails: `HooksError: no implementation for model.fork`. The kit has no bottom that reaches a provider, so a
  test cannot bill by accident.
- `reason: 'nothing-to-fork'` in such a test is whatever the stub says. It does not prove that the engine answers so. The real
  engine did, in a `claude -p` run with no stub: `/fp` as the first message gives `{"isAnswered":false,"reason":"nothing-to-fork"}`
  (`capture.mjs fork-first`). After one answered turn the same call answers (`fork-plain`).
- Router has no code that calls `$.model.fork` or `$.model.complete`, so a Router test would need product code first. The test is in
  `mod/test/fork.test.ts` (2 tests, pass on 2.1.348). It is not wired into `scripts/plugin-test.sh`, because nothing shows that
  `$.model.fork` exists on 2.1.332.
- The same holds for `$.model.complete`: stub `on('model.complete', ...)` the same way. See `docs/backlog/model-complete-untested-on-floor.md`.

### A2. The request a fork sends

From `capture.mjs fork-after-tool` (main: user turn, one Read tool call, tool result; then `/fp`), with the plan-like login
(`PROBE_AUTH=oauth PROBE_BASE=unset`) and the other three combinations (api-key or oauth, loopback or unset):

| Field | Main's last request | Fork |
| --- | --- | --- |
| `model`, `tools` (names, schemas), `thinking`, `context_management`, `metadata` | as is | identical |
| `system[1..]` text | as is | identical |
| `system[0]` (the `x-anthropic-billing-header` block, no `cache_control`) | `cch=<hash>` plus prompt ids | shorter, other `cch`. The hash also differs between two main requests, so the cache must ignore it; not provable here |
| `messages` | the conversation | the same messages, then one assistant row (the reply the main thread got), then `user: <prompt>` as a plain string |
| `max_tokens` | 128000 on opus-5-5 (64000 opus-4-8, 32000 for Kimi and GLM ids) | identical, not capped |
| `thinking` | `adaptive`, `display: updates` | identical |
| `tool_choice`, tools | none, tools sent | none, tools sent unchanged (tools are denied when run, not removed from the request) |
| extras | `diagnostics.previous_message_id` | `diagnostics.previous_message_id`, `fallbacks: [{model}]`, betas `claude-code-side-query-2026-09-29`, `server-side-fallback-2026-06-01`, `fallback-credit-2026-06-01` |
| the fork prompt | | is not stored in the conversation: the next main request has no trace of it |

Cache marks (`cache_control`), every combination:

| Login | Main | Fork |
| --- | --- | --- |
| API key | `ephemeral` (5m) on the last two system blocks and on the last tool result | the same system marks, **one new 5m mark on the last assistant row** (the tail the main thread had not marked); no mark on the fork prompt; no tool or earlier message mark |
| Plan-like (`oauth`) | `ephemeral` with `ttl: "1h"` on the same places, and the beta `extended-cache-ttl-2025-04-11` | **no `ttl`, so 5m**, on the same system blocks and the tail; the beta `extended-cache-ttl` is absent |

So a fork belongs to the 5m group on a plan login, as expected. What the fake API cannot say, and a real call must:

1. Whether a fork's read of main's 1h prefix refreshes that 1h entry, or only a 5m one. The lookup is by prefix content, and the
   `ttl` on a read request is not part of it as far as the documentation says, but no server was asked.
2. What the new 5m tail mark costs. It writes only the assistant tail (a 1.25x write on those tokens).
3. Whether the string-or-block form of a message (the fork sends the environment row as a plain string, main marks it as a one-block
   list) matters to the cache. Main's own later requests change form in the same way.

### Fork and effort

`/fp low` in a session at `medium` (`fork-effort-other`), `result.effort` is `low`:

- Top-level `output_config.effort` of the fork request is `low`; main's next request is `medium` again. The main prefix is untouched.
- On a model that takes effort per message (5.x Claude, below), the fork appends one row `{role: system, content: [], output_config: {effort: low}}`
  after the prompt, and every earlier row stays as main sent it. This is the "cached prefix is read as for any fork" case.
- On a model with top-level effort only (Opus 4.8, Kimi and GLM ids): the fork's top-level effort differs from main's, with no row.
  If the provider keys its cache on effort, the first fork at that level re-writes the conversation (the documented cost; unverifiable here).
- A fork at the session's own effort (`/fp medium`) adds nothing.

## B. Effort on the wire

### B1. What changes between turns

Claude Code always sends **both**: the top-level `output_config.effort` of the request (current level, changes on every request that
changes level) and, on some models, a per-message row `{role: "system", content: [], output_config: {effort}}` placed where the level
changed. The row appears at the first request (inside the environment row) and again after each change.

What decides whether the rows exist is the **model and the experimental-beta switch, not the login or the base URL**:

| Case (`between-turns-step`, levels low, high, medium) | Rows? | Betas seen |
| --- | --- | --- |
| `claude-opus-5-6`, `sonnet-5-5`, `haiku-5-5`; api-key, token or oauth; loopback, `http://api.anthropic.com`, or no base URL | **yes**; the same rows and top-level values in every combination run (api-key, token and oauth on loopback; api-key on `http://api.anthropic.com`; api-key on no base URL; oauth on no base URL for the fork scenarios); the other two models were run on loopback with an API key only | `per-turn-control-2026-07-01`, `mid-conversation-tool-changes-2026-07-01`, `effort-2025-11-24`; oauth adds `extended-cache-ttl-2025-04-11`; the two first-party runs add `mid-conversation-system-clear-at-2026-08-21`, `cache-diagnosis-2026-04-07` |
| `claude-opus-4-8` | no, top-level only | `mid-conversation-tool-changes`, `effort-2025-11-24` |
| Non-Claude ids (`kimi-k3`, `glm-5.2`) on a loopback base URL | no, top-level only | same |
| `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1`, any model | no, top-level only | `effort-2025-11-24` only |
| Bedrock (`CLAUDE_CODE_USE_BEDROCK`, loopback), 5.x model | rows present, but only the one at the start of each request: the fake does not speak Bedrock's event stream, so no history was kept | `per-turn-control-2026-07-01`, `effort-2025-11-24` |

The beta named in the task, `mid-conversation-output-config-2026-07-01`, was **not seen** in any request. The beta that comes with
the rows is `per-turn-control-2026-07-01`.

For Router's `effortSplitsCacheOf` (hooks/native-router.mjs, around line 1813): **Claude Code does not treat a custom `ANTHROPIC_BASE_URL`
differently from the first-party host** in how it states effort. The rows depend on the model. A gateway that receives a 5.x model id gets
per-message rows (and the per-turn-control beta) and may or may not honor them; what the provider does with the top-level value is outside
the client. So `ANTHROPIC_BASE_URL` alone is a weak signal. A stronger one, from the evidence here, is: no rows when the model is not a 5.x
Claude model or the experimental betas are off (then the top-level effort changes, so a provider that caches by effort splits), rows
otherwise (then the top-level value still changes too: whether the API reads the cache by the rows or by the top-level value cannot be seen
from the client; a real call with `usage.cache_read_input_tokens` can).

### B2. Inside a tool loop

`PROBE_EFFORTS=["low","high","max"]`, one user turn with a Read tool call, then a second turn (`tool-loop-then-turn`):

| Model | Request 0 (user input) | Request 1 (tool result) | Request 2 (next user turn) | Request 3 (its tool result) |
| --- | --- | --- | --- | --- |
| `claude-opus-5-6` (rows) | low | **low** (the step asked for `high`; not sent) | max | **max** (asked `medium`; not sent) |
| `claude-opus-4-8`, `kimi-k3` (no rows) | low | **high** | max | **medium** |

So where the model takes effort per message, a new effort reaches the wire only on a request that carries user input, the next turn.
A `turn.step` rewrite on a tool-result step is dropped (the engine's own doc for `TurnStepInput.effort` says so). Elsewhere every step
takes it. Router's mid-loop effort changes therefore do nothing on 5.x Claude models.

### B3. Other facts from the captures

- A `/effort` command run between turns is recorded as a user message with `<local-command-caveat>`, followed by the `system` row with
  the new level.
- With the plan-like login the main thread marks 1h on `system[2]`, `system[3]` and the last tool result (or the environment row); with an
  API key all marks are 5m.

## Not done

- No run on 2.1.332: only 2.1.348 is installed. To check that `$.model.fork` exists there and that the stub test passes:
  `npm i --prefix "$(mktemp -d)/floor" @anthropic-ai/claude-code@2.1.332` then run that `claude plugin test experiments/fork-effort-check/mod`
  and `node experiments/fork-effort-check/capture.mjs fork-first` with `CLAUDE_NATIVE_BIN` set to it. Nothing was downloaded here.
- Needs a real call (not run): whether a fork refreshes the 1h entry of main's prefix and reads it. Plan login, one session:
  turn at t0 (writes 1h), `/fp` at t0+50m (read `usage.cache_read_input_tokens`), a main turn at t0+100m (a read there means the fork
  refreshed it), and the same with no fork as the control.
- Needs a real call: whether per-message rows or the top-level `effort` decides the cache key, and whether the first fork at another effort
  re-writes the conversation on a 5.x model (`usage.cache_creation_input_tokens` of `/fp low` after a `medium` turn).
- Bedrock and Vertex history with rows: needs a fake that speaks the Bedrock event stream.
