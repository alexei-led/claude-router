---
worth: yes
where: lib/wire-effort.mjs:27
added: 2026-12-16
---
# The effort hold assumes `index > 0` means a step with no user input

On a 5.x Claude model with the experimental betas on, Router keeps the first request's effort for a turn's later steps
(`wireHoldOf` in `lib/wire-effort.mjs`), because Claude Code sends a new effort only on a request that carries user input
(`experiments/fork-effort-check/README.md`, branch `research/fork-effort-check`). The hold takes `e.index > 0` as "a
tool-result step", and `firstEffort` is recorded only for `request.index === 0`.

Nobody checked how the engine numbers a prompt queued while a turn runs, or a step after compaction. If such a step has
`index > 0` and carries user text, Claude Code would send its new effort, but Router holds the old one and records an effort
that did not go out. A session resumed mid-turn has no `firstEffort`, so it takes the new effort, which is fine.

To settle it, run the `live-check` skill (or the spike's harness): queue a prompt while a tool step runs and read `index`
and the request's effort rows. If `index > 0`, skip the hold when the step's last message is a user message with text and
not a `tool_result`.
