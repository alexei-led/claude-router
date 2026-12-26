---
worth: later
where: lib/config.mjs:54
added: 2026-12-15
---
# cut over from Table to Auto, then remove the table

The [cutover rule](../plans/paired-benchmark.md#cutover-rule) was fixed before any data: the invariants pass, at least
80% of replayed sessions are usable, shadow covers 30 sessions and 1,000 main turns, and the benchmark shows no paired
regression and at most 5% more cost. After that, the event rates on `auto` decide between removing the table with
`applyMode` and rolling back.

Unknown: every one of those results. Blocked by `paired-benchmark-not-run`.
