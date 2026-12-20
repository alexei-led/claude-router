---
worth: later
where: lib/auto-engine.mjs:390
added: 2026-12-15
---
# Auto picks the weaker of two equally priced routes that both meet demand

`selectTarget` sorts qualifying routes by `maxUsd`, then the current route, then lower capability. Two builds of one model at one price therefore resolve to the weaker build. Seen live on 2026-12-15 in a Synthetic profile that listed DeepSeek V4.1 Flash 1214 and 1017 at the same price, 1017 only as a stand-in: a routine coding turn ran on 1017. The profile now leaves 1017 out, because Auto also does not read `fallbacks`.

The order is documented in [docs/auto-engine.md](../auto-engine.md) ("then the lower capability"), so it may be deliberate: it keeps the stronger route free for harder turns. What would settle it: a case where the weaker route is strictly better to pick at equal cost. Otherwise prefer the higher capability at equal price, or say in the docs that a profile should not list an equally priced older build.
