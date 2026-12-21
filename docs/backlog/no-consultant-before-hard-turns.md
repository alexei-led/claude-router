---
worth: later
added: 2026-12-21
---
# a stronger consultant before hard turns is not offered

Idea: keep the session on the weaker model and change only its effort. Before a turn the classifier rates hard, a
stronger model gives short advice as a read-only subagent. The main model does not move, so the cache is not written
again.

Stage 4 results (setup as in `auto-switches-to-opus-without-measured-gain.md`). The consultant was Opus 5.5 xhigh with
Read, Glob and Grep, given the task and not the conversation:

| Arm | Steps passed | List price per session |
| --- | --- | --- |
| Sonnet only | 11 of 12 | $4.95 |
| Sonnet with advice before the 4 hard turns and one review after each | 12 of 12 | $8.22 |
| Opus on the hard turns | 11 of 12 | $12.75 |

The rule fixed before the test asked for at least 2 steps more than Sonnet only. The consultant gave 1, so on this
workload it is not needed. Other facts:

- The reviews after a hard turn found one problem in 9 calls, on a step that already passed. They cost about $1.20 a
  session for no measured gain. Leave them out.
- The advice before turn 55, the largest context, named the fix for the step 4 benchmark in all three sessions. Over two
  tests, step 4 passed 3 of 7 times on Sonnet only, 9 of 9 with advice and 6 of 7 on Opus.

To settle it, test advice only, at hard turns with a large context, on a second workload. Opt-in, with a configurable
consultant whose default is the next stronger model, and no fixed call limit. The earlier prototype that asked a
tool-less model after repeated Bash failures was not this design and was not tested in this form.
