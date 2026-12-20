# Stage 8: the hard-step comparison stopped

**No valid candidate result.** The client binary changed during the first candidate session. Router's driver rejected the session after grading and stopped the [planned comparison](../plans/router-2.0/stage8-screen.md). The second task did not run. No session was retried.

## What completed

On 20 December 2026, Claude Code ran checkout `5610765` on the public ledger. Each session started from a clean copy with a short read of `go.mod` on Sonnet low. For the concurrency task, the classifier returned high in all three attempts. Effort is requested, not provider-confirmed.

| Completed configuration | Hard turn | Checks | Requests including lead-in | Claude equivalent | Active seconds | Wall seconds |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Session Auto | Opus xhigh | 7/7 | 11 | $0.3981010 | 100.554 | 111.836 |
| Sonnet-only Table | Sonnet xhigh | 7/7 | 7 | $0.1325923 | 52.659 | 64.094 |

Both passed the race check. Sonnet-only Table used 66.7% less Claude list-price equivalent and 47.6% less active time than Session in this one comparison. These are whole sessions, not a controlled estimate of switching cost. The first Opus request read zero cached tokens, while the first hard Sonnet request read 4,586. The runs also produced different amounts of work.

## Why the result is incomplete

The candidate went directly to Opus xhigh (`upgrade`), not through the [intermediate effort](../auto-engine.md#one-effort-step-before-switching). The log records the tier and move but not every input to the gate. It does not identify which condition failed. Even without the stop, this was not a test of the intermediate step.

The driver checked Claude Code 2.1.352 at launch and the session initialization matched. The installed executable's hash changed, and its version was 2.1.353 at the final check. The driver reported `Stage6: client drift` (the shared driver's error prefix). A path and a starting hash did not keep the binary fixed. The 7/7 grade on the excluded snapshot is **not** a candidate pass. Keep the attempt for accounting only.

## Total use

All three probes cost $0.0308305 equivalent. The two completed scored cells cost $0.5306933. The rejected attempt cost $0.4169602. Including all six sessions: **$0.9784840 equivalent**, 36 model requests, 446,932 input tokens including cache, 26,382 output tokens and nine Jev log observations. No overage was observed. Claude subscription equivalents are not cash. Jev cash cost is unknown.

The [sanitized receipts](../../experiments/mod-router/results/stage8-screen.json) retain the excluded attempt with `complete: false`. The [accounting test](../../test/stage8-results.test.mjs) checks prices, totals and the exclusion. Do not combine these results with [Stage 7](stage7-episode.md): the initial history and task horizon differ. A new comparison needs a separate freeze and authorization.
