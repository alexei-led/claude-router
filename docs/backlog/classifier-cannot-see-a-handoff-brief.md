---
worth: later
added: 2026-12-26
---
# a prompt that points to a brief file is rated without the brief

Lead-to-worker prompts often say "read this file and act". In the decision rows of 2026-12-24 to 2026-12-26, 30 of 105
composer turn starts were such handoffs, and 29 of them had a top probability below 0.75. The ratings spread from
`micro` to `high` for near-identical wording, and 3 ran on Haiku.

To settle it: grade a sample of the briefs by hand and compare with the served route. A fix must keep file text out of
the classifier unless the user allows it.
