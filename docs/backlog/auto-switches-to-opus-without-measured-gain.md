---
worth: later
added: 2026-12-21
---
# Auto's move to Opus on hard turns costs 2.6 times more with no gain on Stage 4

Test: whole 60-turn sessions of the Stage 4 scenario in `router-experiment/stage4`. Every arm used Sonnet 5.5 with
the effort Auto chose per turn in a recorded run. Hidden tests graded turns 15, 30, 45 and 55. The test
`TestS1_StopInsideCallbackStopsFurtherCalls` was left out of every score, because it fails at random on correct code.
The kept trees were graded a second time, one at a time.

| Arm | Steps passed | List price per session |
| --- | --- | --- |
| Sonnet only | 11 of 12 | $4.95 |
| Opus 5.5 xhigh on the 4 turns rated hard, Sonnet after them (what Auto does now) | 11 of 12 | $12.75 |

Each arm missed one step 4 benchmark (`MonthlyTotals` at 410 and 425 ns a call against about 42). The extra cost of the move
comes from writing the whole context again for Opus and back for Sonnet: about 720K cache-write tokens in turns 1 to 54,
against about 200K for Sonnet only.

This is one workload, so Auto's defaults stay as they are. To settle it, run the same three-arm design on a second
multi-turn workload with graded steps. If the move to Opus again gives no gain there, Auto should move only when
effort is already at the top for the current model, or after failures.
