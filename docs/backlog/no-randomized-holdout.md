---
worth: yes
where: lib/activity-stats.mjs:350
added: 2026-12-14
---
# nothing shows whether routing helped

**Cheaper → back up** counts what followed a cheaper move, but has no comparison group, so it cannot say whether
routing helped. Design a randomized holdout.

Blocked on data: the counts started over in 1.40.0 (2026-12-14) and need a few weeks.

Two parts of a design (2026-12-27): randomize a small share of choices where more than one route is good enough, and
keep all cases of one task in the same split (tuning, calibration or holdout) before any replay result counts.
