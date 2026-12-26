---
worth: yes
where: lib/route.mjs:434
added: 2026-12-26
---
# A fallback stand-in can pass the cold-write cap

In `table` and `shadow`, a `fallbacks` target of a held model is checked for availability, history, images and context,
not for `policy.cashCapUsd`. With `fallbacks: {opus: ["sonnet"]}`, Sonnet billed as `credits`, Opus held and 600,000
tokens of context, the cold write is about $2.40 against the default $2 cap, and the request is still sent. Mid-turn
replacement takes the same path. A fix must check the cap on the resolved fallback effort and the current cache state,
for the chain entry and the nearest-tier replacement.
