---
worth: yes
where: lib/policy.mjs:67
added: 2026-12-20
---

# at the top tier, a Table failure can end in a downgrade

In Table, `decide()` (`lib/policy.mjs:67-75`) escalates on a new repeated failure through `escalateTo(incumbent)`. On
the top tier (`high`) that returns null. The failure is then not consumed: `escalatedSignature` is not recorded, no
hold starts, and `decide()` goes on to the hold check and the classifier's votes. A lower answer that does not read as
the same task (`sameTaskOf`: no `midTurn`, no `progress`, `continuation` under `continuationMass`), or one with
`downAllowed`, then moves the route down while the failure is unresolved.

Seen in a hook probe for the stuck-check work (branch `feat/stuck-loop-recovery`): Table with the classifier answering
`low`, continuation 0, and a `npm test` loop. Two escalations took the route from `low` to `high`. After a pass, the
next loop reached its first step on turn 9. That turn had a fresh `facts.failure` with a new signature, yet the
decision was `downgrade` to `low`, not an escalation. `test/hook-stuck-loop.test.mjs` starts on `micro` so that its
three escalations stay below the top tier.

Auto does not fall through: `advanceDemand` (`lib/auto-engine.mjs:73-85`) consumes every fresh failure, at demand 3
too. It records the signature and index, sets `headroom` and starts a hold, so no vote moves demand down on that
turn. A failure that has already escalated blocks only the one-vote handoff (`lib/auto-engine.mjs:108`), not an
ordinary vote downgrade after the hold.

What a fix must keep: one escalation per failure signature; the cash gate on a real move; downgrades for a new task
once the failure is gone. Probably the Auto form: at the top tier, a fresh failure records `escalatedSignature`,
starts the hold and reports its own reason (Auto uses `escalation-exhausted`), and the route stays.
