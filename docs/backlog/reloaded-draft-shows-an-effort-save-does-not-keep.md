---
worth: later
where: lib/config.mjs:464
added: 2026-12-26
---
# After Reload, a route draft can show an effort that Save does not store

Two sessions in one project: A picks another model for a route and does not save. B changes the effort of the same route
and saves. A presses **Reload**. A still shows its whole drafted route, because `effectiveRoutes` keeps an edited route
as a unit, but Save stores only the field A changed, so B's effort runs with A's model. Preview and Save must use the
same unit. Found in review, not reproduced here. It is worth a fix if it is ever seen outside a review.
