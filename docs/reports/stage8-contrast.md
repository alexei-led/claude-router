# Stage 8: try Sonnet before Opus?

This is an offline sensitivity calculation, not a routing rule. The [Stage 7 screen](stage7-episode.md#where-the-difference-arose) has one independently graded hard step per arm. Sonnet `xhigh` in the Sonnet-only Table arm cost **$0.2170492** and took **93.829 seconds**. Opus `xhigh` in the Episode arm cost **$0.5686214** and took **110.080 seconds**. Both passed 7/7 checks and made eight requests. The generated histories and work differed. Neither run retried the task.

Costs are Claude list-price equivalents, not cash. Classifier cash cost is unknown. The time is active time, including classifier and tools, not end-to-end wall time. The requested effort is not provider-confirmed. The differences do not establish that model choice caused them.

## One retry: the threshold

Let `q` be the unknown chance that Sonnet needs one Opus retry. Assume the Sonnet attempt always costs `S`, direct Opus costs `D`, and a retry costs `D + E`, where `E` is extra work or lost cache reuse compared with direct Opus. Each attempt includes its own work. Do not add the first attempt twice. Then:

```text
try first: S + q × (D + E)
direct:    D
break even: q = (D − S) / (D + E)
```

Below the threshold, trying Sonnet has a lower **expected** cost or time in that scenario. At the threshold they tie. The formulas assume a known failure signal, at most one retry, and the same fallback cost regardless of what the first attempt changed. They do not establish whether the retry succeeds or whether the two paths have equal quality. A probability of needing retry is not a cache-miss probability.

Use the observed turn costs and times as fixed illustrative inputs. The extra penalty ranges below are **assumptions**, not observed bounds. They can represent added tokens, lost reuse, corrective work, or time after the first attempt. Cache loss is included only in `E`; the observed direct Opus cost already includes its own cache writes. Actual losses, failed-attempt work and time can lie outside these ranges.

| Extra cost on retry, list-price equivalent | Break-even `q` |
| ---: | ---: |
| $0.00 | 61.83% |
| $0.10 | 52.58% |
| $0.25 | 42.95% |

| Extra active time on retry | Break-even `q` |
| ---: | ---: |
| 0 seconds | 14.76% |
| 30 seconds | 11.60% |
| 120 seconds | 7.06% |

Within these ranges, the threshold decreases as the penalty grows. The time threshold is lower than the cost threshold for these particular receipts. **No success or failure probability was estimated.** One task, one run per arm and no observed retry cannot establish one, a speed benefit, or a quality guarantee. The calculation also ignores unknown classifier cash charges and other work not in the receipts.

## Separate evidence and next test

In [Stage 6](stage6-ledger.md#matched-prefix-turns-154), the native Sonnet run missed one concurrency check at turn 15; an earlier interrupted attempt passed that same checkpoint. The two routed runs passed. The native run later stopped on an unresolved usage discrepancy at turn 55. These are separate runs and do not supply a calibrated `q`; do not pool or splice them into Stage 7.

A later separately authorized test needs independently graded hard tasks, a defined retry trigger and outcome, matched workspaces and provider settings, repeated counterbalanced arms, and complete failed-attempt, retry, cache, classifier and time accounting. Keep the independent evaluation separate. This screen does not authorize a model call or change a default.

Recalculate from the sanitized Stage 7 record without a model call:

```sh
node experiments/adaptive/stage8-contrast.mjs
node --test test/stage8-contrast.test.mjs
```
