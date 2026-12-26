---
worth: yes
where: lib/cost.mjs:66
added: 2026-12-26
---
# A clamped effort can rise to `max` when a model lists its efforts out of order

`clampEffort` returns `supported[0]` when no listed level is at or below the wanted one. With
`models.opus.efforts: ["max", "xhigh"]`, which validation accepts, the built-in `medium` route sends `max`, although
`xhigh` is the lowest level listed. Choose the lowest listed level in `EFFORTS` order.
