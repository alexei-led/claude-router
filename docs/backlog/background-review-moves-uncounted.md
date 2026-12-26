---
worth: later
where: hooks/native-router.mjs:3116
added: 2026-12-14
---
# a cheaper move by a background review is not counted

Only the first decision of a turn can start a watch (`advanceDown` in `lib/activity-stats.mjs`), so a mid-turn review
that moves to a cheaper route adds nothing to **Cheaper → back up**. The bar undercounts moves.

On 2026-12-15 the maintainer's records held 89 reviews and none moved to a cheaper route; 3 of 178 turn starts did. Do
this when a review makes such a move: count them in `$.store` `decisions:v1:` rows with `kind: review`.
