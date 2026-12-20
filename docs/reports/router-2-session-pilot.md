# Session Auto: live multi-turn comparison

On 18 December 2026 all three configurations passed all 12 code checks per arm. The session policy changed the requested effort on all 24 matched turns versus Router 1.43.0. It used fewer output tokens and finished the user turns sooner in this small pilot. **All 130 scored model replies came from Sonnet 5.5.** The pilot did not test switching models, returning to a warm cache or compaction.

**Measurement limitation:** The driver ran `/router decisions 60` after each routed turn to verify the route. Its output was visible to the agent. Six of six 1.43 reports and four of six candidate reports mentioned Router or its logs. Native had no such command. The commands had no direct inference charge, but those extra messages can change later prompts, cache writes, classifier advice and answers. The routing logs differed across the two versions. Treat these as observed whole-configuration totals, not causal savings. Do not pool this run with a clean follow-up.

## Scored results

| Arm | Code checks | Requests | Output tokens | Claude equivalent | User-turn time | Full wall time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A · Native, no Router | 12/12 | 43 | 13,802 | $0.228207 | 128.6 s | 208.8 s |
| B · 1.43.0 Auto effort-first | 12/12 | 45 | 13,715 | $0.292761 | 131.1 s | 224.9 s |
| C · candidate Auto session | 12/12 | 42 | 9,369 | $0.226362 | 99.7 s | 193.3 s |

Time sums six sessions per arm. User-turn time includes inference, classifier wait and tool use. It excludes the diagnostic commands, startup and external grading. Full wall time includes these, plus driver checks. Native and routed arms did different amounts of setup work. The first two turns through the first code change took 55.2 s, 54.9 s and 46.4 s respectively, before grading.

### Pairwise comparison

A negative change means less cost or time for the named arm. Compute the percentage from totals before rounding. A win counts a lower sum across the four turns of the same task and repeat.

| Comparison | Equivalent change | Lower cost | User-turn time change | Faster | Code grade changes |
| --- | ---: | ---: | ---: | ---: | ---: |
| B vs A | +28.29% | 0/6 | +1.92% | 3/6 | 0 |
| C vs A | −0.81% | 3/6 | −22.46% | 6/6 | 0 |
| C vs B | −22.68% | 6/6 | −23.93% | 6/6 | 0 |

C and A were close in Claude equivalent. The difference is less than two tenths of a cent across six sessions. Jev cash cost is unknown, not zero. There is no evidence here of a net cost advantage over native or of equivalent quality on unseen work.

## What changed

Each session started with Sonnet 5.5 at `xhigh`. A never loaded Router. B requested `xhigh` on all turns. C requested `low` on 16 turns and `high` on eight. Both repeats followed the same paths:

| Task | Inspect | Implement | Report | Extend |
| --- | --- | --- | --- | --- |
| Totals and report | low | low | low | low |
| Interval union | low | high | high | high |
| Concurrent ledger | low | low | low | high |

All six C starts exercised discovery. Only the two interval runs used the early effort increase on the second prompt. The ledger increases came after two medium votes. The ledger task was an implementation exercise, not an actual failed-check recovery. A control's fixed effort is its launch setting. Routed pairs are the first Router decision on each turn. Reply identities verify the model, not provider-effective effort or a wire capture.

The first read-only turn and the third report made no file changes. Their texts have no independent quality score. A pass here means passing the external code checks only. The grader ran outside the workspace and never supplied its verdict as an in-session tool result. It cannot establish that Router saw a successful checkpoint for a downgrade.

## Method

- Three [public task families](../../experiments/adaptive/session-pilot-cases.mjs), three configurations, two paired repeats. One fresh conversation per cell, four consecutive prompts, one evolving Go file. The second repeat reversed task and arm order. Runs were serial. No retry, infrastructure failure or interrupted cell.
- Direct personal Claude Max, Claude Code 2.1.352, Read and Edit only, no MCP or subagents. A had no Router or classifier. The routed arms each used a private temporary profile, the same Jev protocol, Balanced mode, no background reviews and the same declared ratings. Opus 5.5 was available in both. The marketplace copy was off. B loaded a checkout whose runtime matched tag `v1.43.0`. C loaded `7af4fd077258c4c427f4d2233b68e155af6fcef8`. Both manifests still said 1.43.0. The distinct runtime digests identify the code.
- The profiles used the Stage 5 model catalog with Sonnet high = 2 and xhigh = 2.5, as in the [single-turn pilot](router-2-go-pilot.md). Explicit ratings isolate the policy comparison from the new evidence lookup. This does not test the quality of the new priors or any non-Claude deployment.
- The [grader](../../experiments/adaptive/checkpoint-grader.mjs) was checked with six passing and six deliberately broken implementations. Each submitted snapshot ran in a separate non-root Docker container with no networking, no host mounts, a read-only root, bounded CPU, memory, processes and time, plus a standard-library import allowlist. Turns two and four required cumulative `go test -race` passes. The grader received code and tests, not the arm.
- The [sanitized receipts](../../experiments/mod-router/results/router-2-session-pilot.json) list each turn in `fields` order. Null grades are probes or ungraded read-only turns. Input includes cache reads and writes. The [accounting tests](../../test/v2-session-pilot-results.test.mjs) check pairing, rates, time and costs. Sonnet fresh input, reads, one-hour writes and output cost $2, $0.10, $4 and $10 per million tokens respectively. The reconstruction agreed with every CLI receipt.

| Phase | Model requests | Jev calls | Input tokens | Output tokens | Claude equivalent |
| --- | ---: | ---: | ---: | ---: | ---: |
| Three preflight turns | 9 | 2 | 24,469 | 843 | $0.0331099 |
| 72 scored turns | 130 | 48 | 541,703 | 36,886 | $0.7473296 |
| Total | 139 | 50 | 566,172 | 37,729 | $0.7804395 |

The subscription reported no overage. These amounts are list-price equivalents, not an invoice. No hidden evaluation data was used.

## Next comparison

The [loopback check](../../experiments/mod-router/scripts/provider-acceptance.mjs) reproduced the problem with a mid-session diagnostic and passed when all diagnostics followed the last user reply. That correction does not change this live run.

Verify the plugin and profile before scoring in a separate preflight. During the scored conversation, collect route evidence outside the message history or read decisions only after the last scored reply. Check that a diagnostic canary never reaches later model or classifier inputs. Use a longer task with a verified in-context checkpoint, a genuine failure and an independently calibrated need for a second model. Require actual escalation and return before drawing a conclusion about those mechanisms. Do not change defaults on this evidence.
