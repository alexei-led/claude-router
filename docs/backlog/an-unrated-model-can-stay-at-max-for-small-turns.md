---
worth: later
where: lib/auto-engine.mjs:651
added: 2026-12-28
---
# a one-model profile with no ratings can stay at `max` for micro and low turns

With no rated route, `selectTarget` takes the cheapest unrated one, and on a price tie the current one. Demand has no effect. Simulated on 2026-12-28 with the built-in `deepseek` profile under `classic`, `effort-first` and `goal-first` (the same holds for any one-model profile without ratings): from `low` or `high` a micro turn keeps that effort, and from `max` it keeps `max`. An unrated escalation goes `low` to `high` to `max`, and nothing brings it back down, so a failed check can leave small turns at `max`. Since `deepseek-flash` stopped taking stored ratings, this is what a DeepSeek user without declared `capability` gets.

Settles it: an attested rating source for DeepSeek V4.1 Flash 1214 that may apply to `deepseek-flash`, or a decision that unrated routes follow the profile's tier routes. A fix must keep that user declarations win and that Auto never reads an unrated route as meeting the demand.
