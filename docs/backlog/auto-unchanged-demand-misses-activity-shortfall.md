---
worth: yes
where: lib/auto-engine.mjs:885
added: 2026-12-20
---
# Auto can keep a route rated too low after the kind of work changes

At unchanged demand, Auto can select a stronger target but stay on the incumbent with `no-evidence`, even when the
incumbent's rating for the new activity is below demand. Ratings can differ by activity. The normal upgrade branch
compares demand to the last accepted demand, not the current route's rating for the new activity.

Smallest deterministic reproduction, using `proposeAutoRoute` in balanced mode with `autoPolicy: "effort-first"`,
`activityRouting: "on"` and only Opus and Sonnet available:

Since 2.2.0 Auto leaves a Claude `max` out unless a written route names it, so repeat this with `sonnet@xhigh` in place
of `sonnet@max`.

- Rate `opus@xhigh` as 3 for code and 2 for ops; rate `sonnet@max` as 1 for code and 3 for ops.
- Start with `opus@xhigh`, demand 3 and accepted demand 3. Give a confident high answer for ops, with history known
  and dwell and downgrade checks allowed.
- The target is `sonnet@max`, but the move is `no-evidence` and the route remains `opus@xhigh`, rated 2 for ops.

The same result occurs in v2.0.1 with no pending drop at all, and when a drop waits for dwell. With a held drop, the
sticky-effort bug can erase the accepted demand and make the later activity change look like an upgrade.

A fix must reassess the current route when activity changes without treating every change as permission to switch.
Keep the normal upgrade evidence, probability and switching-cost checks, as well as the existing eligibility and safety
constraints. Test both a genuine shortfall and an incumbent that is already adequate.
