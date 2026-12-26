---
worth: maybe
where: lib/auto-engine.mjs (addUpUpgrades)
added: 2026-12-26
---
# Classic Auto never adds up hard answers, so a long conversation can stay on a weak route

An upgrade needs one answer above a bar that rises with the cache cost of the switch. At 200K tokens or more the bar can
pass 0.84. In `effort-first`, `goal-first`, `session` and `episode`, hard answers in a row add up. In `classic` they do
not (`counts` in `addUpUpgrades` requires `effortFirst`), so a session where every answer is 84% sure stays on
`upgrade-pending`.

Seen on 2026-12-26 in a search over 200,000 random histories: 31 of 100,256 that ended in hard work finished on a weaker
route than in 2.3.0, all for this reason, and 5,251 finished on a better one.

To fix it, let `classic` add up as well and run `experiments/adaptive/auto-gate.mjs`. Switches and cost will rise.
