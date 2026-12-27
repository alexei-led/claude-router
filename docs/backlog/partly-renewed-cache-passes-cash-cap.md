---
worth: yes
where: lib/policy.mjs:179
added: 2026-12-27
---
# a partly renewed cache skips `cashCapUsd`

A keep-warm ping renews only the part it read. `renewedLoop` (`hooks/native-router.mjs`) stores that part as
`prefixTokens` with a new `lastAt`, and both cash gates (`cashGate` in `lib/policy.mjs`, `cash-cap` in
`lib/auto-engine.mjs`) then treat the whole model as warm. Once the first lifetime is over, the rest is a cold write
that no cap sees: with 290,000 tokens of which 170,000 were renewed, a move to that model writes 120,000, which can be
above the default cap. It needs a credits-billed model that was pinged.

A fix must tell a partly renewed entry from one a request wrote (an ordinary warm entry is also shorter than the next
prompt), check the unrenewed part against the cap in both engines, and keep the state schema readable.
