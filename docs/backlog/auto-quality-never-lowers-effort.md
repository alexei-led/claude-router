---
worth: yes
where: lib/auto-engine.mjs:743
added: 2026-12-26
---
# Auto in quality mode stays at Opus xhigh after one hard prompt

In the decision rows of the newest sessions (2026-12-24 to 2026-12-26), 202 of 210 Auto rows in quality mode ran
`opus@xhigh`. 59 of those had accepted demand 1.5 or lower. 59 rows ended `downgrade-pending`, and none moved down.

A drop needs two votes and at least 90% probability, also when only the effort changes. The rows store only the top
tier's probability: it reached 90% in 2 of 63 `micro` or `low` answers, so this is a lower bound of the mass.

An effort change kept the cache: 3% of the next requests rewrote more than half the prompt, against about 83% after a
model change. So the same bar is stricter than the cost of an effort drop.

Unknown: the saving. Output is about 20% of the list cost of these requests, and output per request did not differ
much between efforts in the logs. Compare matched turns before lowering the bar.
