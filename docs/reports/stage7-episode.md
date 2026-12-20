# Stage 7: when does it pay to return?

**Episode can change the first effort. It will not switch from Opus back to Sonnet at the explicit-cache prices used in Stage 6.** The short-work test alone rules that out. Do not spend another full ledger run to demonstrate a return with this setup. Keep Table as the default.

## Live four-arm results

**Sonnet-only Table with adaptive effort was fastest and cheapest in this run.** All four configurations completed the same 16 prompts and passed 7/7 checks on the concurrency task at turn 15, including the race check. This was one run each and one graded task, not evidence of equal quality on other tasks.

| Configuration | First requested effort | Turn 15 model at xhigh | Requests | Output tokens | Claude equivalent | Active seconds | Wall seconds |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| A · Native Sonnet | xhigh | Sonnet | 51 | 37,197 | $0.7570 | 286.0 | 297.1 |
| B · Sonnet-only Table | high | Sonnet | 45 | 19,706 | $0.4600 | 166.8 | 177.9 |
| C · Session Auto | xhigh | Opus | 47 | 27,321 | $1.1051 | 269.4 | 280.8 |
| D · Episode Auto | low | Opus | 45 | 17,924 | $0.7691 | 185.0 | 196.2 |

Active time includes classifier, model and tool work. Wall time also includes session setup and grading. B used 39.2% less Claude list-price equivalent and 41.7% less active time than A. D used 30.4% less equivalent and 31.3% less active time than C. Against B, D cost 67.2% more and took 10.9% longer.

### Where the difference arose

- **Startup:** All three routed runs received the same tier on all 16 prompts. The first tier was micro. Episode selected its easy start. Session stayed at xhigh. Their requested pairs differed only on turns 1–5. The logs do not include probabilities, so the run cannot prove how the classifier split its vote.
- **Before the hard task:** Episode cost $0.1665 on turns 1–14, against $0.2256 for Sonnet-only Table. Both took about 70 seconds.
- **Hard task:** Turn 15 cost $0.5686 and took 110.1 seconds with Episode, versus $0.2170 and 93.8 seconds with Sonnet-only Table. Both made eight requests. The first Opus request in Episode wrote 18,963 tokens and read none. The first Sonnet request in B read 26,775 and wrote 352. The histories and output lengths differed. Do not attribute the entire gap to the switch.
- **Afterward:** Both Auto runs stayed on Opus for turn 16. Episode did not propose a return. The ledger supplied no native Bash verification. The last turn alone does not test a sustained period of easier work.

Test whether Sonnet xhigh can handle a hard step before paying for a model switch. Compare that choice with immediate escalation on multiple independently graded tasks. Retain recovery on hard failures. Neither this screen nor [Stage 6](stage6-ledger.md) establishes that one model always suffices.

### Accounting and evidence

Claude Code 2.1.352 ran checkout `fab0a62` on the first 16 turns of the public Stage 4 ledger. All four probes passed. All eight sessions exited successfully, with no retries or observed overage. The four scored runs used 188 requests and $3.0912812 equivalent. The probes added eight requests and $0.0362377. Total: **196 Claude requests, 51 Jev log observations, 4,553,186 input tokens including cache, 102,792 output tokens and $3.1275189 equivalent**. This is not a cash charge. Jev cash cost is unknown.

The driver reconciled request, reply, usage and price evidence. A second local calculation matched the per-turn counters, cumulative totals and grades. The [sanitized record](../../experiments/mod-router/results/stage7-screen.json) uses `S` for each Sonnet reply and `O` for each Opus reply, in order. No turn mixed models. The [receipt test](../../test/stage7-screen.test.mjs) checks order, model counts, prices and totals. Requested effort is not provider-confirmed effort. Fresh workspaces do not guarantee cold caches.

The sections below separate earlier experiments, modeled prices and local Claude Code requests.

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

## Four-arm protocol

The [driver](../../experiments/adaptive/stage7-run.mjs) uses a separate fresh conversation and workspace for each probe and scored arm. The public Stage 4 ledger, pinned images, isolated check tool and external grades are the same as in [Stage 6](stage6-ledger.md#method-and-limitations). No scored turn gets a diagnostic command. The ledger tool is not a foreground Bash check. It cannot establish a verified return, even on a 60-turn run.

| Arm | Configuration |
| --- | --- |
| A | Native Sonnet 5.5 xhigh without Router |
| B | Table with Sonnet only and tier-dependent effort |
| C | Balanced Session Auto, Sonnet and Opus |
| D | Balanced Episode Auto, same catalog, ratings, cache and votes as C |

B is a policy comparison, not Auto with switching removed. The driver probed A/B/C/D, then scored A/D/B/C once each. Compare task grades first, then active and wall time, list price, responding model, requested effort and classifier calls. Effort is not proof of provider execution. An identical path is inconclusive. No retries, splicing or automatic second block.

A 16-turn screen includes one graded checkpoint and can test launch, accounting and escalation. A separate 60-turn plan includes four checkpoints. The authorization covered only the completed 16-turn run and its probes. No further runs are authorized. The driver freezes the client, checkout, code, profiles, order, task tree and prompts. A numbered launch requires the frozen digest and a fresh initial quota observation. Do not run it without separate approval of providers, outbound public workload, quota and stop conditions.

| Stop | 16 turns (completed) | 60 turns (not run) |
| --- | ---: | ---: |
| Claude equivalent, total / scored session | $24 / $5 | $100 / $24 |
| Requests / classifier log observations | 500 / 75 | 2,000 / 270 |
| Input including cache / output tokens | 40M / 600k | 280M / 2.6M |
| Elapsed time | 90 minutes | 6 hours |

Each probe has a $0.50 client budget. **These are between-turn stops, not hard caps.** One prompt can produce multiple requests before control returns. Do not use this driver for a hard spending limit. Jev counts come from debug log entries, not invoices. Jev cash cost is unknown. Claude subscription equivalents are not cash.

The first probe requires an independently observed `opening-rate.json` in the private plan directory: `five` and `week` are utilization fractions, `at` and `until` are observation and earliest reset times in Unix milliseconds. Never infer a reading from a previous trial. Start each session at most at 50% five-hour and 60% weekly use. Stop at 85% five-hour use, reset, a reading 30 minutes old, overage or missing evidence.

The driver records each attempt before dispatch. It pairs stream IDs with assistant fragments, compares final request counters with turn usage and cumulative model deltas, then checks the provider, list prices, cache classes and reported total. Fresh input excludes reads and writes. The summary includes both. It preserves numeric partial evidence on client errors. Missing cost stays unknown. Unassigned usage, a rejected turn or an incomplete arm stops the comparison. A reconciled cost is not a passing grade.
