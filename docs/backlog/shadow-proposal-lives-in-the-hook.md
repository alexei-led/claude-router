---
worth: later
where: hooks/native-router.mjs:2535
added: 2026-12-13
---
# `shadowProposal` could move to `lib/`

A call-graph scan on 2026-12-13, when the hook was 5,312 lines (7,987 at 2.2.2), found about 2.5% that can move, because almost every function
takes `$` or router state. `shadowProposal` is the one candidate: about 120 lines built from `lib/` calls, covered by
about 60 hook tests.

Unknown: whether moving 120 lines is worth the churn. Measure again before proposing a wider split.
