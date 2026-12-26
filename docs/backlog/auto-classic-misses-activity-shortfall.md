---
worth: yes
where: lib/auto-engine.mjs (newWorkEvidence)
added: 2026-12-20
---
# Classic Auto can keep a route rated too low after the kind of work changes

Ratings can differ by activity: a route can be rated 3 for code and 2 for docs. When the work changes and the demand
stays at 3, `classic` keeps the running route with `no-evidence`, although it is now rated too low. The other Auto
policies move up after `upgradeVotes` hard answers at the start of a turn (`newWorkEvidence`). `classic` is the
default policy, and it is left as it was, because the same rule fails the frozen limits of the offline gate there.

To see it, remove `effortFirst(config) &&` in `newWorkEvidence` and `rememberMetWork`, and run
`node experiments/adaptive/auto-gate.mjs --root . --targets activity-shortfall`. Measured on 2026-12-26 for `classic`
with two models, 120 sequences:

- Hard turns below need: 206 to 106 of 781. After a change of work: 153 to 60 of 434.
- Switches: 149 to 197. Cost: 1.05 to 1.07 times.
- Guard fails: 3 sequences differ outside the declared exception. The first is sequence 44, turn 27.
- Quality fails: 602 easy turns late in a segment stay at high effort, limit 600, base 598.

On 240 sequences that no variant was tuned on: hard turns below need 455 to 280 of 1662, late turns at high effort
1303 to 1294 of 1357, switches 314 to 396, cost 1.03 times. So the late-turn failure does not repeat there. The guard
compares every route, so it rejects any variant that acts on noisy answers.

Decide whether the two limits are right for this case before the next attempt. Do not change them only to pass.
