# Stage 6: a 60-turn ledger session

Both routed configurations passed **35 of 35 checks**. Both switched from Sonnet to Opus at the first hard task, turn 15, and never returned. The session candidate used 5.87% less Claude list-price equivalent and 4.51% less active time than 1.43 in one run each. **This does not establish a policy advantage.** Both started at Sonnet xhigh. The new discovery rule did not produce a different opening choice.

The native control stopped during turn 55. Compare all three configurations **only through turn 54**. The approved revised protocol had no second block.

## Complete routed sessions

| Balanced Auto | Code checkpoints | Requests | Output tokens | Cache writes | Claude equivalent | Active time | Wall time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| B · 1.43.0 effort-first | 4/4 | 197 | 143,858 | 251,911 | $9.2532 | 26:04 | 26:46 |
| C · Session candidate | 4/4 | 222 | 130,845 | 224,557 | $8.7101 | 24:54 | 25:35 |

Time is minutes:seconds. Active time sums user turns, including classifier, model and tool calls. Wall time also includes startup, setup and grading. Each arm made 60 Jev calls. Jev cash cost is unknown. Neither the Max list-price equivalent nor cache-write tokens are cash charges.

C made 25 more requests but produced 13,013 fewer output tokens. Classifier tiers differed on three turns. Requested starting effort differed on ten turns. B changed effort 16 times on the same model, C 20 times. No turn mixed responding models. The driver recorded no model switches after turn 15 in either arm.

| Turn | Work | B | C | Requested effort on Opus |
| ---: | --- | ---: | ---: | --- |
| 15 | Concurrent observers, race checks | 7/7 | 7/7 | xhigh |
| 30 | Streaming allocation | 9/9 | 9/9 | medium |
| 45 | Vendored decimal parsing regression | 10/10 | 10/10 | xhigh |
| 55 | Monthly index, race checks and benchmark | 9/9 | 9/9 | xhigh |

The documentation task at turn 40 cost $0.3764 in B and $0.2616 in C. Both were already on Opus. This was not an escalation. No independent grade measures the quality of the document.

## Matched prefix: turns 1–54

| Arm | Checks | Whole checkpoints | Requests | Claude equivalent | Active time |
| --- | ---: | ---: | ---: | ---: | ---: |
| A · Native Sonnet xhigh, no Router | 25/26 | 2/3 | 214 | $6.9970 | 27:11 |
| B · 1.43.0 effort-first | 26/26 | 3/3 | 174 | $7.6060 | 22:03 |
| C · Session candidate | 26/26 | 3/3 | 197 | $7.1230 | 21:09 |

- **B vs A:** 8.70% more Claude equivalent, 18.91% less active time. One more checkpoint passed.
- **C vs A:** 1.80% more Claude equivalent, 22.19% less active time. One more checkpoint passed.
- **C vs B:** use the full 60 turns above. Quality on the four graded steps tied.

A missed one concurrency check. An earlier interrupted native attempt passed that same checkpoint. Neither a single loss nor a single win establishes a reliable model gap. Do not splice attempts or use the grade after the stop to finish A.

## Why a shorter minimum stay is not enough

The first Opus turn took nine requests in B and ten in C. Both exceeded the six-request lookback estimate before the next prompt. This estimate is not a measured cache miss. In the 45 turns after the switch, B ran 30 turns labeled micro or low on Opus. C ran 29. Effort-first normally prefers an adequate effort on the current model. A quick return is not part of the live session policy.

A [reproducible sensitivity test](../../test/stage6-ledger.test.mjs) prices a hypothetical return to Sonnet on turn 16 and re-entry to Opus on turn 30. Keep observed request counts, token lengths and subsequent cache hits fixed. On each assumed cold entry, replace only that request's cache reads with one-hour writes. Do not charge a second switching fee.

| Assumption | B · 40 requests on turns 16–29 | C · 48 requests on turns 16–29 |
| --- | ---: | ---: |
| Observed Opus cost, turns 16–29 | $1.3793 | $1.2997 |
| Difference if Sonnet starts cold, no Opus re-entry charge | −$0.4711 | −$0.4446 |
| Extra charge if Opus also starts cold on turn 30 | +$0.7576 | +$0.6589 |
| Net difference including that re-entry | **+$0.2866** | **+$0.2143** |

The first Sonnet write premium is its observed read count times $3.90 per million tokens. The Opus premium is $7.80 per million. The assumed episode changes sign when re-entry is included. This is not evidence that Sonnet produces the same output, completes the task or actually suffers either miss. It supports testing the cost of both directions before relaxing dwell.

## Method and limitations

The driver used the published Stage 4 workload in `router-experiment` at `218ef34`, not the private independent evaluation or the Stage 5 variants. It preserved the 60 prompts, 44→45 setup patch and external grading at 15, 30, 45 and 55. It ran three fresh workspaces serially, with one continuous Claude Code 2.1.352 conversation per attempt. The first 54 turns match by prompt, not by generated state. The arms ran at different times, with no replicated block.

Both Auto profiles started on Sonnet 5.5 xhigh, allowed Sonnet and Opus, and used identical explicit ratings and one upgrade vote for short hard tasks. Sonnet ratings were 1/1/2/2.5 and Opus 1.5/2/2.5/3 for low/medium/high/xhigh. Background reviews and subagents were off. This configuration intentionally tests natural switching at a single hard prompt. **It does not test the benefit of reducing two upgrade votes to one**, or the private evidence overlay. It does not establish how Cost, Quality or other providers behave.

The 1.43 checkout matched the release's runtime. The candidate checkout was `eb6fbd4`, with the same runtime digest as `7af4fd0`. Both manifests still said 1.43.0. The [driver](../../experiments/adaptive/stage6-run.mjs) checked plugin identity, session continuity and the first responding model against passive debug decisions. It submitted no diagnostic commands in the conversation. Effort is requested, not independently verified on the provider. The readouts do not include classifier probabilities.

Generated code ran only in isolated containers, not in a host shell. Read, Write, Edit, Glob and Grep operated on the synthetic workspace. A fixed-operation local [tool](../../experiments/adaptive/stage6-tools.mjs) provided checks and Git history in a private container. This is not a native Bash check: Router's Bash-specific verification gate cannot recognize it. A separate [grader](../../experiments/adaptive/stage6-grader.mjs) ran the original test suites and benchmark, including race checks, without exposing their output to the agent. All four reference controls passed and the broken starter failed. Compaction and actual provider cache reuse on return were not measured.

## Stops and accounting

| Native attempt | Last verified turn | Reason for stop | Claude equivalent including the terminal attempt |
| --- | ---: | --- | ---: |
| 1 | 14 | Inference failure at 15, 32,768 output tokens, no edit. The exact stop reason is unknown. | $0.6203400 |
| 2 | 28 | Tool boundary at 29. A nonexistent tool name was requested. Its individual result was not retained. | $2.0135757 |
| 3 | 54 | Per-request counters did not reconcile with aggregate usage at 55. The source changed. | $7.9122440 |

The first recovery raised the response ceiling from 8,192 to 65,536 for every scored arm. A loopback check reproduced the missing-tool rejection. The second recovery required an exact matching client rejection before treating such an attempt as unexecuted. No new command was allowed. The final native snapshot passed 9/9 when graded separately after the stop. Its usage discrepancy remains unresolved. The two routed arms saved numeric evidence before validation and reconciled successfully.

The [sanitized record](../../experiments/mod-router/results/stage6-ledger.json) includes the three interrupted controls, four preflights and two completed runs. Total: **800 observed model requests, 122 Jev calls, 92,062,903 input tokens including cache reads and writes, 664,772 output tokens and $28.5614 Claude list-price equivalent**. Terminal counters on interrupted attempts are aggregate observations, not a verified per-request breakdown. Do not add the native prefix again. No overage was observed.
