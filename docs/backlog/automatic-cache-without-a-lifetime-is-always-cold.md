---
worth: later
where: lib/cost.mjs:25
added: 2026-12-27
---
# an automatic cache with no stated lifetime always reads as cold

`AUTOMATIC_CACHE`, used for a non-Claude model such as `gpt-…` under an explicit `cache` setting, has no `lifetimeMs`, so `aliveMs` is 0. `hitChance` then starts from the unlikely prior (0.05) even a second after a reply, and `learnReply` records nothing for a return after other requests. Found while writing a compaction shadow test, which had to set `cache.lifetimeMs`. To settle: whether an unknown lifetime is meant to read as cold, or a default lifetime is missing.
