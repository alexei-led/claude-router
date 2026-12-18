# Router 1.43.0: two Go coding tasks

On December 18, 2026, all three configurations passed both tasks twice. The two Auto policies selected identical starting routes on all 12 matched turns. Sonnet 5.5 answered every scored request. This comparison did not exercise a switch to Opus or demonstrate a benefit from effort-first.

## Completed sessions

Each configuration ran four sessions. Each session had three user turns. A session passed only if all three code snapshots passed the cumulative tests.

| Configuration | Sessions passed | Checkpoints passed | Main requests | Output tokens | List-price equivalent | Seconds |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Auto, classic | 4/4 | 12/12 | 33 | 15,414 | $0.2995 | 129.1 |
| Auto, effort-first | 4/4 | 12/12 | 35 | 15,732 | $0.3075 | 133.9 |
| Table, Sonnet only with variable effort | 4/4 | 12/12 | 32 | 13,391 | $0.2538 | 113.0 |

Seconds sum the time for each coding turn. They exclude initialization, status commands and grading. The totals cover all completed sessions. The cost per completed success was $0.0749, $0.0769 and $0.0634 respectively.

Both Auto policies started two turns at `high` and ten at `xhigh`. The Sonnet-only control started all 12 at `high`. The control allowed effort changes but never made one. The first decision gives the requested effort. A provider reply confirms a model, not the effort it used.

## Method

- The user installation matched the signed release in 90 hook, library and manifest files. The client was Claude Code 2.1.352. Each run used a fresh restricted workspace and direct first-party Max access. Router was the only installed plugin in the session. Six bundled client components remained active.
- The balanced profiles used the Stage 5 Sonnet and Opus ratings. The control used the Sonnet tier table. Each session started on Sonnet at `high`. Background reviews and subagent routing were off. Jev classified each prompt. These are not the shipped catalog defaults.
- The stock task required detached snapshots, atomic multi-item reservations and concurrent transfers without overflow or deadlock. The journal task required an ordered upsert, cursor pagination and concurrent atomic updates.
- The agent used Read and Edit on a Go source file. It made 42 edits. It had no shell, grader access or network tools. An external runner tested snapshots with Go 1.27.4 and `go test -race` in a non-root container with no network or host mounts. Both reference implementations passed. Both broken starters failed.
- The order was fixed before scoring and reversed on repeat two. Each workspace was fresh. The provider can still reuse common prefixes. No output or score from a previous session went into the next prompt.
- The runner matched the serving model to the initial decision, examined every response model and reconciled per-turn request counts with Router. The 36 scored turns had 36 positive classifier answers and no denied tool calls. The two tasks were development fixtures, not the separate sealed evaluation set.

## Accounting and limits

[Sanitized evidence](../../experiments/mod-router/results/router-1.43.0-go.json) contains the run order, profile hashes, grades, starting effort and per-turn counts. Each session lists three tuples in `turnFields` order. The `input` count includes cache reads and writes.

For each scored turn, multiply fresh input tokens by 2, reads by 0.1, one-hour writes by 4 and output by 10. Divide the sum by one million. This calculation reproduced all 36 reported costs.

| Phase | Model requests | Jev calls | Input tokens | Output tokens | List-price equivalent |
| --- | ---: | ---: | ---: | ---: | ---: |
| Three live preflight turns | 9 | 3 | 25,672 | 778 | $0.0343703 |
| Interrupted attempt | 6 | 2 | 26,785 | 2,166 | $0.0427615 |
| Completed comparison | 100 | 36 | 562,236 | 44,537 | $0.8607814 |
| Total | 115 | 41 | 614,693 | 47,481 | $0.9379132 |

The runner interrupted the first stock control after two prompts because the client did not repeat the quota reading. The approved retry used a fresh workspace. The correction accepted the last unexpired reading for up to four minutes within that session. No prompt, profile, grade or order changed. The interrupted attempt has no grade. Its cost brings the Sonnet-only total to $0.2965 before preflights.

No overage was reported. Subscription equivalents are not a cash bill. Jev charges are unknown. The two Auto configurations performed different amounts of work despite identical starting routes. Small cost differences cannot establish causal savings.

For the next comparison, require development cases where the candidate and baseline make different choices. Include a long history, a short hard step, a graded report, and a task that needs recovery. Keep the independent holdout sealed. This run does not meet the [default cutover requirements](../plans/paired-benchmark.md#cutover-rule).
