---
worth: later
where: lib/compact-shadow.mjs
added: 2026-12-27
---
# a model switch never weighs compacting first

Router weighs it in [shadow](../routing.md#compacting-before-a-switch-shadow) only: nothing compacts. What would settle
a real version is data from the shadow records:

- how many switches say "would compact", and their estimated saving, over several weeks of real sessions (a session keeps
  its last 60 decision rows, so read `/router report` before they roll off);
- predicted against actual switch write, to confirm the pricing;
- after a real summary request, its cache read, output and compacted size against the 2026-12-27 medians;
- what a summary loses (decisions, constraints), which no record here measures.

Turn it on, behind a setting that is off by default, only if "would compact" switches are frequent enough for their
saving to repay 44 s (p90 66 s) each, the predicted write stays within about 20% of the actual one, and a manual review
of compacted sessions finds no lost goal, failing check or edited file. The 150,000-token floor and the 25% margin in
`COMPACTION` were chosen, not measured.

A real version must defer the switch until after `turn.complete` (`$.session.compact` is refused inside `prompt.submit`
and `turn.step`, and needs an interactive session) and tell the summary to keep the goal, the failing check and the
edited files. The `session.compact` path from `turn.complete` is not verified on `MIN_CLAUDE_CODE`.
