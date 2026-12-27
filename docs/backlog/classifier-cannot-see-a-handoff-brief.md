---
worth: yes
where: lib/handoff.mjs
added: 2026-12-26
---
# whether sending the named file improves the classifier's tier is not measured

`context.sendNamedFile` (off by default) sends the start of a file a typed prompt names. The test behind it, `clef-flash`
on 90 files with no correct-tier labels, changed the tier in 44 cases, mostly upward. That does not show the new tiers
are right, and the top probability barely moved, so do not use it as the measure.

Label real handoffs and compare the tiers with and without the excerpt. Decision rows keep `briefEnough`, the
classifier's answer to whether the context was enough; check whether it predicts a correct tier. Also unchecked live:
that each classifier with the extra question accepts it.

Picked for 2.4.0. `context.sendNamedFile` was on in none of the maintainer's profiles on 2026-12-27, and no sibling
router reads files with a small model. Done: a local digest of the whole file beside the excerpt (`fileDigest` in
`lib/handoff.mjs`), and subagent briefs. Still open, in order: turn it on and label the tiers; only then try a model
summary, in shadow.

Also not checked: Ollama's default context is 4,096 tokens under 24 GiB of video memory
(docs.ollama.com/context-length), Router sets no `num_ctx`, and a request with dialogue, excerpt and digest can be near
it. A cut request would not show as an error. Measure `prompt_eval_count` on a long turn. Workers AI cuts a long
`state` too: `clef-flash` takes 24,576 tokens. A subagent has no decision row: only its band says whether a file went.
