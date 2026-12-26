---
worth: yes
where: lib/auto-engine.mjs (shortfallAbove)
added: 2026-12-20
---
# Classic Auto can keep a route rated too low after the kind of work changes

Ratings can differ by activity: a route can be rated 3 for code and 2 for docs. When the work changes and the demand
stays at 3, `classic` keeps the running route with `no-evidence`, although it is now rated too low. The other Auto
policies move up after `upgradeVotes` hard answers (`shortfallAbove`). `classic` is the default policy, and it is
left as it was, because the same rule fails the frozen limits of the offline gate there.

To see it, remove the `effortFirst(config)` check in `shortfallAbove` and run
`node experiments/adaptive/auto-gate.mjs --root . --targets activity-shortfall`. Measured on 2026-12-26 for `classic`
with two models:

| | 120 sequences of the gate | 240 new sequences |
| --- | --- | --- |
| Hard turns on a route rated too low | 206 to 96 of 781 | 455 to 268 of 1662 |
| Easy turns late in a segment at high effort | 598 to 602 of 619, limit 600 | 1303 to 1294 of 1357 |
| Switches | 149 to 199 | 314 to 401 |
| Cost | 1.05 to 1.07 times | 1.03 times |

The gate fails on the 602, and on its guard: 3 sequences differ from the base outside the declared exception, the first
in sequence 44, turn 27. The guard compares every route, so it rejects any variant that ever acts on a noisy answer.

In `quality` mode the hard turns go from 190 to 72 of 781, and from 427 to 224 of 1662 on the new sequences, at 1.04 to
1.07 times the cost. There 13 sequences differ outside the exception, and the late turns do not change.

Decide whether the two limits are right for this case before the next attempt. Do not change them only to pass.
