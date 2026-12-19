# Stage 7: when does it pay to return?

**Episode can change the first effort. It will not switch from Opus back to Sonnet at the explicit-cache prices used in Stage 6.** The short-work test alone rules that out. Do not spend another full ledger run to demonstrate a return with this setup. Keep Table as the default.

No paid Stage 7 session has run. The evidence below separates recorded experiments, modeled prices and local Claude Code requests.

## Recorded results

[Recalculate the comparisons](../../experiments/adaptive/stage7-contrast.mjs) from the two sanitized records. Compare only matching prompts and horizons. These were different runs, not identical generated histories.

| Workload | Code checks | Claude list-price equivalent | Active seconds |
| --- | --- | --- | --- |
| [Four-turn pilot](router-2-session-pilot.md), six sessions each | Native, 1.43 and Session all 12/12 | $0.2282 / $0.2928 / $0.2264 | 128.6 / 131.1 / 99.7 |
| [Ledger](stage6-ledger.md), turns 1–54 | Native 25/26, 1.43 and Session 26/26 | $6.9970 / $7.6060 / $7.1230 | 1,631.1 / 1,322.7 / 1,269.2 |
| Same ledger, all 60 turns | 1.43 and Session both 35/35 | $9.2532 / $8.7101 | 1,564.0 / 1,493.5 |

The pilot included routing diagnostics in the conversation. It never left Sonnet. The two complete ledger runs moved to Opus on turn 15 and stayed. Session took less active time than native in both comparisons, but the price difference changed sign. There was only one complete ledger run per routed configuration. Do not pool the workloads or attribute the differences to the policy.

A separate local audit of the retained numeric receipts matched per-turn usage to cumulative model deltas and list prices on all 120 routed turns (419 requests). This checks counters, not reply identities. The public records contain the aggregates, not those raw events. The native turn 55 discrepancy remains unexplained. Its post-stop grade is excluded.

## Two different cost questions

**What if the observed work had run on Sonnet?** Keep the recorded request and token counts for turns 16–29. Replace the first request's reads on turn 16 with one-hour writes. Then vary the fraction of Opus reads lost on turn 30. The table shows the modeled cost of switching minus staying. Negative means cheaper.

| Recorded path | Requests on 16–29 | No Opus reads lost | All Opus reads lost | Break-even fraction lost |
| --- | ---: | ---: | ---: | ---: |
| 1.43 | 40 | −$0.4711 | +$0.2866 | 62.18% |
| Session | 48 | −$0.4446 | +$0.2143 | 67.48% |

These are fractions of **tokens**, not estimated miss probabilities. The calculation does not predict completion, output length, latency or cache reuse.

**What can the policy justify before it knows the future?** [Episode](../auto-engine.md#episode-routing) requires a saving even for one short request with no output saving, a cold Sonnet entry and cold Opus re-entry. Per million context tokens, the Sonnet write costs $4. Staying on Opus costs at most $4 in the low estimate. Losing an Opus read adds $8 − $0.20 = $7.80. The difference is positive for any positive context at these rates, even before testing repeated expiry.

The [runtime cost test](../../test/stage7-contrast.test.mjs) uses the first turn-16 input and read counts as a fixed context and assumed Opus prefix. This short-work case costs an extra $0.6563 and $0.6165 respectively. Both paths keep Opus across horizons of 1, 5, the observed request count and 64. This is a stress test, not a reconstruction of the original Router state. A less conservative rule needs evidence about remaining work and re-entry. Do not shorten dwell, disable accounting or assume a hit.

## What the real client dispatched locally

The [loopback test](../../experiments/mod-router/scripts/provider-acceptance.mjs) runs the checkout in Claude Code with scripted replies and no provider credentials. It checks the actual Messages requests. It asks for diagnostics only after the final task.

- With the same split vote (55% low, 40% micro, 5% medium), Session requested Sonnet xhigh. Episode requested Sonnet low and then high when demand increased.
- A second script ran a fixed local Node check, not generated Go. Two Sonnet requests preceded nine Opus requests. This satisfied the ordinary eight-request dwell **after** the first Opus reply. With no caching, Episode sent the final two requests to Sonnet and recorded `episode-return`. Session kept Opus. With explicit caching, Episode kept Opus.
- [Hook and replay tests](../../test/hook-episode.test.mjs) also cover failed checks, stale checks after edits, ordinary reads, missing reply identity and manual off/on.

Reproduce from the repository root without a paid call:

```sh
node experiments/adaptive/stage7-contrast.mjs
node --test test/stage7-*.test.mjs test/episode-*.test.mjs test/hook-episode.test.mjs
npm run test:providers
```

## Proposed four-arm screen

The [driver](../../experiments/adaptive/stage7-run.mjs) uses a separate fresh conversation and workspace for each probe and scored arm. The public Stage 4 ledger, pinned images, isolated check tool and external grades are the same as in [Stage 6](stage6-ledger.md#method-and-limitations). No scored turn gets a diagnostic command. The ledger tool is not a foreground Bash check. It cannot establish a verified return, even on a 60-turn run.

| Arm | Configuration |
| --- | --- |
| A | Native Sonnet 5.5 xhigh without Router |
| B | Table with Sonnet only and tier-dependent effort |
| C | Balanced Session Auto, Sonnet and Opus |
| D | Balanced Episode Auto, same catalog, ratings, cache and votes as C |

B is a policy comparison, not Auto with switching removed. Probe A/B/C/D, then score A/D/B/C once each. Compare task grades first, then active and wall time, list price, responding model, requested effort and classifier calls. Effort is not proof of provider execution. An identical path is inconclusive. No retries, splicing or automatic second block.

A 16-turn screen includes one graded checkpoint and can test launch, accounting and escalation. A separate 60-turn plan includes four checkpoints. Neither plan authorizes execution. The driver freezes the client, checkout, code, profiles, order, task tree and prompts. A numbered launch requires the frozen digest and a fresh initial quota observation. Do not run it without separate approval of providers, outbound public workload, quota and stop conditions.

| Proposed stop | 16 turns | 60 turns |
| --- | ---: | ---: |
| Claude equivalent, total / scored session | $24 / $5 | $100 / $24 |
| Requests / classifier log observations | 500 / 75 | 2,000 / 270 |
| Input including cache / output tokens | 40M / 600k | 280M / 2.6M |
| Elapsed time | 90 minutes | 6 hours |

Each probe has a $0.50 client budget. **These are between-turn stops, not hard caps.** One prompt can produce multiple requests before control returns. Do not use this driver for a hard spending limit. Jev counts come from debug log entries, not invoices. Jev cash cost is unknown. Claude subscription equivalents are not cash.

The first probe requires an independently observed `opening-rate.json` in the private plan directory: `five` and `week` are utilization fractions, `at` and `until` are observation and earliest reset times in Unix milliseconds. Never infer a reading from a previous trial. Start each session at most at 50% five-hour and 60% weekly use. Stop at 85% five-hour use, reset, a reading 30 minutes old, overage or missing evidence.

The driver records each attempt before dispatch. It pairs stream IDs with assistant fragments, compares final request counters with turn usage and cumulative model deltas, then checks the provider, list prices, cache classes and reported total. Fresh input excludes reads and writes. The summary includes both. It preserves numeric partial evidence on client errors. Missing cost stays unknown. Unassigned usage, a rejected turn or an incomplete arm stops the comparison. A reconciled cost is not a passing grade.
