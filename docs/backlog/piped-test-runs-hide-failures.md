---
worth: maybe
where: lib/facts.mjs:326
added: 2026-12-20
---

# Agents often pipe their test runs, which hides every failure from escalation

`npm test 2>&1 | tail -30` exits with `tail`'s status, 0, so Claude Code returns a result that is not an error. Neither
the 2.0 pair rule nor the unreleased stuck-loop rule (local branch `feat/stuck-loop-recovery`) sees the failure. That
rule also leaves piped commands out of a check loop on purpose (`verifies` rejects `|`).

Seen in the Router 2.1 check, Part B probes (`experiments/router-2.1-check/receipts/live/` on the local branch
`test/router-2-1-evidence`, not merged). Three of four real sessions
piped `npm test` at least once: Opus in probes 1 and 2, and Haiku in probe 4. Probe 4 piped every run: six runs and five
edits on a failing check, with no failure signal at all. An allowlist of `Bash(npm test)` does not stop this. Claude
Code allows the compound command because `tail` is read-only.

So the stuck-loop trigger may fire much less often in real use than the plain-command cases suggest. Options for a fix:
read the check's failure from piped output (for example a runner's failure summary), or tell the agent not to pipe test
runs. A fix must not count a piped run that really passed as a failure.
