---
worth: yes
added: 2026-12-27
---
# the cost doctor does not yet say what could go to a subagent, or what a change would save

`scripts/cost-doctor.mjs` (2.4.0) reads transcripts and advises on three things: main-thread cost by context size,
cache written again after it expired, and cache written on model switches. It predicts no saving.

What remains:

- It does not say which work could go to a subagent.
- A compaction what-if was tried by hand and did not calibrate (it reproduced 82% of the recorded cost). A saving from a
  counterfactual needs a model that first reproduces the record.
- It counts no output cost, no fast-mode price, and no `advisor_message` iterations in a reply's usage.
- It runs only from a checkout or the package. Whether a Mod can read transcripts is not checked; the usage records in
  `$.store` may be enough to show part of it in the pane.
- Drop it if the advice only repeats the obvious.
