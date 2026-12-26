---
worth: later
where: lib/auto-engine.mjs:867
added: 2026-12-26
---
# Auto in quality mode rarely lowers effort

In 39 turns of the decision rows of 2026-12-24 to 2026-12-26, 10 started at accepted demand 1.5 or lower and stayed at
`opus@xhigh`. The votes had passed. The fresh answer did not reach 90%, and no check had passed since the last switch.
In 2 of the 10 the fresh answer was `high`, so lowering them would have been wrong.

The estimated gain is small: 1 to 7% of the list cost of Opus turns and 1 to 20% of model time. An effort change kept
the cache in 35 of 35 changes on Opus 5.6 and Sonnet 5.6.

The candidate change is to skip the dwell and check gates when only the effort changes on a model whose cache is shared,
with one vote to raise it again. Run it in shadow first, then the hard-turn quality gate.
