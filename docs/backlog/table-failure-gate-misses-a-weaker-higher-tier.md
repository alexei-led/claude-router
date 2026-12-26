---
worth: maybe
where: lib/policy.mjs:139
added: 2026-12-26
---
# In Table, a repeated failure can still move to a higher tier that runs a weaker model

A failure that no stronger route can use holds a move down (`downgrade-held`), but only in the branch for a lower tier.
When the running model is stronger than every tier's route, such as a session on a model that no tier names, a strong
vote for a higher tier moves to that tier's weaker model at once.

`test/route.test.mjs` already has sessions of this kind. Found by review, not seen in a real session. The gate should
compare the routes, not the tiers.
