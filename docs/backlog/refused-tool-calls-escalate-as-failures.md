---
worth: yes
where: lib/facts.mjs:72
added: 2026-12-20
---

# Refused tool calls escalate the route as if they were repeated failures

A `Write` call that Claude Code refuses counts as an edit attempt (`editAttempt`, lib/facts.mjs:72), and the refusal comes
back as an error `tool_result` with the same text each time. Two refusals with a refused `Write` between them therefore
match the pair rule in `repeatedFailure` (lib/facts.mjs:80), and the route escalates with no failing check behind it.

Seen in the Router 2.1 check, Part B probe 2, on 2.0 (4ded6d8), Table engine. The receipt is
`experiments/router-2.1-check/receipts/live/probe-base-2.json`. The allowlist was Read, Edit and `Bash(npm test)`. The
agent's `Write` was refused three times with the same text, and two other Bash calls were refused. Replaying the session
through 2.0's `extractFacts` gives a failure before turn 3. At turn 3 the decision was `escalation`, `opus@high` to
`opus@xhigh`, and the only errors were refusals. The first probe shows the same escalation at turn 3.

Not checked on the candidate (feat/stuck-loop-recovery). It keeps the pair rule for errors that are not a check's
failures, so it likely does the same. The check and its receipts are on the local branch `test/router-2-1-evidence`,
not merged.

A fix must not count a refused call as an edit attempt or as a failure. It must still count real repeated errors. The
refusal texts are "Claude requested permissions to write to ...", "This command requires approval" and "... can't be
checked before it runs".
