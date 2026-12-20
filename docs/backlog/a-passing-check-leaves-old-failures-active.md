---
worth: later
where: lib/facts.mjs:80
added: 2026-12-20
---
# A passing check leaves old failures active

Seen only in simulation: no cases in 30 days of real sessions, and no savings in the simulation with default settings. Revisit when a real session escalates over a check that already passed.

When the same foreground Bash check passes in the same working directory with a trustworthy exit status, clear its earlier failure evidence. Leave the evidence alone if the directory or status is uncertain or the runs overlap, and do not shorten an escalation hold already in force.
