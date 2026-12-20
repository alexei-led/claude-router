---
worth: later
where: lib/facts.mjs:75
added: 2026-12-20
---
# A refused edit counts as an attempt at a fix

`editAttempt` looks at the call, not at its result. When a command fails twice and the only edit between the two runs was refused or failed, the pair still counts as a repeated failure, and the route escalates although nothing was changed.

Seen only in simulation: 3 beside 125 real escalations without reviews, 10 beside 637 with them, when 6% of the edits are refused. There was no case in 30 days of real sessions. An edit tool call with an error result should not count. A Bash command that edits a file and then fails should still count, because it ran.
