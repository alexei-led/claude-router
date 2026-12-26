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

A prompt queued while a turn runs breaks that. Measured on Claude Code 2.1.358 with a real `claude -p` against the
loopback API of `experiments/fork-effort-check`, with a Bash call that sleeps while the second prompt goes in:

| Second step of the turn | `index` | Effort asked for | Effort sent |
| --- | --- | --- | --- |
| Tool result only | 1 | high | low, the first request's |
| Tool result and the queued prompt | 1, same `turnId` | high | high |

- When Router sets the effort, it asks for the old one, so the record is right, but a raise that could go out with the
  prompt waits for the next turn.
- When Router leaves a step alone, `nativeObservation` records the first request's effort, and Claude Code can have sent
  another one.

To fix it, drop the hold on a step that carries a person's text, and let that step's effort be the one that later tool
steps keep. `turn.step` gives only `messageCount`, so the text must come from the transcript or from `prompt.submit`. The
trace has to record it too, because replay applies the same hold (`lib/replay.mjs`). A step after compaction is not
checked.
