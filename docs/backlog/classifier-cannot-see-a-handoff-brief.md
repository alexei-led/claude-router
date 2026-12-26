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
