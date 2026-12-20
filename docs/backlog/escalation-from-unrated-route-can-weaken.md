---
worth: yes
where: lib/auto-engine.mjs:505
added: 2026-12-20
---
# an escalation from an unrated route can go to a weaker rated one

When Auto escalates from a rated route, it looks for a higher rating. From an unrated route there is nothing to
compare, so any rated route that meets the demand counts as stronger. Neither the model's `strength` nor the effort is
checked.

Seen through the hook with the default models and classic Auto, in every mode: a repeated failure moves `opus@xhigh`
to the unrated `opus@max`. The next new failure moves it back to `opus@xhigh` with the reason `escalation`, so the
session alternates between the two. From an unrated `fable@low`, the same rule went to `opus@xhigh`, which also
rewrites the conversation for another model. The Auto that the pane selects (`episode`) does not reach an unrated
route this way with the default ratings, but a profile with unrated models can.

A fix can apply the same test as `stepsDown` in that file: leave out a route with a weaker model or a lower effort. It
must still let an unrated start reach a good rated route: a session on Sonnet high in classic Auto, where Sonnet has
no ratings, now escalates to `opus@medium`, and that is useful although the effort is lower. So the rule probably
needs the strength alone across models, and the effort only within one model.
