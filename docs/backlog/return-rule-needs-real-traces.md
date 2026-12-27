---
worth: yes
where: lib/cost.mjs:189
added: 2026-12-16
---
# the return rule is untested on real traces and uses fixed return odds

`policy.returnRule` stays `shadow`: the only replay run was on synthetic episodes (36 sessions, 5,461 requests), where
applying it changed no switch and raised the estimated cache cost by 0% to 8%. No exported trace exists on this Mac
(`router-traces*.json` is empty), so the real effect is not measured. Turn on `/router engine shadow`, export traces
with `/router trace export`, replay with `scripts/replay-traces.mjs`, and compare `returnRule` set to `apply` and `off`.

Also open: `RETURN_CHANCE` and `LATE_RETURN_SHARE` are one developer's 60-day averages, not learned per model. The
learned store (`lib/cache-model.mjs`) could count episode lengths per cache key, as it counts hits. A downgrade back to
the model Router left needs `minDwellRequests` (8) requests, which is more than the lookback of 6, so the credit for a
return on the last warm requests can only reach upgrades unless the dwell is shortened. Keep the dwell and vote gates.

`litellm-router` (off by default) takes the horizon from the median length of the last five tasks of the same phase,
in place of a fixed number. Its evidence is two traces. Try it against the fixed 5 in replay before any live use.
