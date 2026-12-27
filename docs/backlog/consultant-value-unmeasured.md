---
worth: later
added: 2026-12-21
---
# the consultant's effect on quality and total cost is unmeasured

The consultant shipped in 2.1.0 as experimental and off by default. No live run has yet shown that advice saves cost or keeps quality against a normal switch:

- live5 (2026-12-21) never consulted: the test profiles gave models no `strength`. It served as an A/A run: one graded step and about 8% list cost apart between identical arms.
- live6 skipped every hard prompt as `cheaper`, because a resumed `claude -p` process priced the switch at zero context (fixed in 2.1.0).
- The release smoke (fork of a 38-turn session, step-4 prompt) gave advice from Opus in 80 s for $0.34.
- The Stage 4 prototype ([report](../reports/consultant-stage4.md)) is the only quality evidence: at about 320K tokens, advice passed 6/6 for $1.93 against a switch at 4/4 for $4.20.

What would settle it:

1. One matched pair after a plan reset: fork one long session at a hard, hidden-graded step into the consultant and a normal switch, grade the step, then run one identical short follow-up for the return leg. Record cache reads and writes, list cost and elapsed time. Repeat across independent prefixes only if the first pair is promising. Run each fork in the base session's directory and restore the tree between forks: a fork from another path would see the base's absolute paths in its history.
2. A second multi-turn workload with graded steps, with advice only before hard turns at a large context. On Stage 4
   ([report](../reports/consultant-stage4.md)) advice passed one step more than Sonnet only, and the rule fixed before
   the test asked for two.
3. Real opt-in use. After about 30 calls in at least five sessions: keep it if at least 80% of started calls end `held`, the mean wait is at most 45 s and adviser cost per held turn is at most $0.30 (failed calls included). Consider a default for a workload only with matched grades and lower total cost in repeated pairs. Remove it if fewer than half hold and the pairs show no benefit.

On 2026-12-27 the maintainer's installed records met the third test: 40 calls in 16 sessions, 37 `held`, about 18 s of
mean wait and about $0.05 for each held turn. The "experimental" label was dropped on that, and it stays off by
default. This says nothing about quality: the first two tests are still open, and they decide whether it can be a
default for any workload.
