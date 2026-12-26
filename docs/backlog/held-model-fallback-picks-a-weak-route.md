---
worth: yes
where: lib/auto-engine.mjs:529
added: 2026-12-26
---
# Auto's fallback from a held model can take the lowest effort

When no rated route is left, the unrated pool is sorted cheapest first. Unrated efforts of one model tie, so config
order wins and the lowest effort runs. Seen on 2.1.1: demand 3, the top model held, served `sonnet@low` in a profile
that declared Sonnet `capability: {}`.

With rated routes the pick can be the most expensive one: with the default profile and a local overlay, Opus held at
demand 3 gives `fable@max`. With bundled ratings only (`classic`, no overlay) it gives `haiku@high`.

A fix must keep an unrated route from reading as qualified, and test a held top model at demand 3 with and without an
overlay.
