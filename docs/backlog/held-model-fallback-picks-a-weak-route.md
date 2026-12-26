---
worth: yes
where: lib/auto-engine.mjs:529
added: 2026-12-26
---
# Auto's fallback from a held Opus can be far below demand

Sonnet 5.6 has no bundled rating (`capability: {}` in `lib/config.mjs`). When no rated route passes, the unrated pool
is sorted cheapest first. Unrated efforts of one model tie, so config order wins and the lowest effort runs.

- Live, 2.1.1, quality mode, demand 3, Opus held: outcome `unknown-only`, served `sonnet@low`.
- Offline with the defaults and no evidence overlay, Opus held, demand 3: `haiku@high`.
- Offline with a local overlay that rates Sonnet: `fable@max`, the most expensive route in the catalog.

Unknown: why the live session had no Sonnet rating although its local overlay rates Sonnet 5.6.

A fix must keep an unrated route from reading as qualified. Test a held top model at demand 3 with and without an
overlay.
