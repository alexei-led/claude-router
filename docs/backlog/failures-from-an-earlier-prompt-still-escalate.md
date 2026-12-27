---
worth: later
where: lib/facts.mjs:30
added: 2026-12-27
---
# failures from before the current prompt still count

`extractFacts` counts every failed command in the last `FAILURE_WINDOW` messages; no prompt boundary was seen in that
code. `codex-router` ignores failures from before the current prompt. It may be intended, such as for "it still fails".
Settle that first, then count in real sessions how often an escalation rests on a failure from an earlier prompt.
