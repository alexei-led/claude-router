---
worth: later
where: hooks/native-router.mjs:3014
added: 2026-12-13
---
# one step can read the transcript more than once

`transcript($)` is called separately by the observed move, the mid-turn review and others, so a long tool loop can
read the whole history several times per step.

Unknown: the cost. Measure reads and time on long tool loops first. If it matters, share one snapshot per step before
considering `PostToolUse` and `PostToolUseFailure`. Keep the rewind, compaction and interrupted-turn behavior.
