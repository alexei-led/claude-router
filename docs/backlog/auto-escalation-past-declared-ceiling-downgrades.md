---
worth: yes
where: lib/auto-engine.mjs:513
added: 2026-12-20
---
# Auto escalation past the declared ceiling moves to a weaker unrated model

When Auto escalates and no declared candidate meets the demand, the pool falls to candidates with no declared capability
(`outcome = 'unknown-only'`, reason `escalation-unknown`, lib/auto-engine.mjs:513). The move then takes the cheapest of
them, which can be weaker than the route it leaves. `haiku@low` was chosen in place of `opus@xhigh`.

Seen in the Router 2.1 check (receipts/S1-stuck-loop--auto--plain--stuck.json, decisions 6 and 7; the check is in
experiments/router-2.1-check): a stuck loop of seven failed runs, one per turn, on feat/stuck-loop-recovery. The sixth
failure is the second step of the loop. The first step escalated `opus@medium` to `opus@xhigh`, as intended. The second
step went to `escalation-unknown`, `claude-haiku-5-5@low`, and stayed there through the pass turns. The same loop on 2.0
(4ded6d8) and on fix/selection-quality stayed on `opus@medium`, because 2.0 has no step rule for a repeated check.

A fix must keep an escalation from landing below the incumbent's strength. The fix must also decide what escalation past
the declared ceiling should do: stay on the top declared route, or try unrated candidates only when they are at least as
strong. Table is not affected in the same way, since its top tier is `high` and a second step has no route to move to.
Check with the Part A check again after the fix. Not checked: whether 2.0 reaches this path through two different
repeated failures in a row. The check, its receipts and the stuck-loop rule are on local branches
(`test/router-2-1-evidence`, `feat/stuck-loop-recovery`), not merged; the 2.1 release that carried them was cancelled.
