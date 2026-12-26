---
worth: yes
where: lib/replay-trace.mjs:57
added: 2026-12-26
---
# A replay trace drops the cells set to use their tier

`routeTable` keeps only tiers with a value, so a `null` cell (**Use tier model**) is missing from `activities` and
`configuredActivities` in a trace. `opsFloor` in `lib/route.mjs` tells a `null` cell from a missing one: it leaves the
first alone and can raise the second to the `ops` route. A replay can then pick a stronger route than the run did, and
the mismatch blocks the replay report. Keep the `null`, and check that stored traces from before still read.
