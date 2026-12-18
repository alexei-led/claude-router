# Router 2.0 candidate: live Go pilot

On 18 December 2026, real Claude Code agents passed the tests in **24 of 24 sessions**. The comparison of routing policies was **inconclusive**. All 24 classifier answers were `low / code / produce`. Neither Auto policy changed the starting effort. Sonnet 5.5 answered all 72 model requests, and every starting decision requested `high`.

## Scored sessions

| Configuration | Passed | Main requests | Output tokens | Claude list-price equivalent | Seconds |
| --- | ---: | ---: | ---: | ---: | ---: |
| Auto, goal-first | 8/8 | 24 | 3,979 | $0.1085428 | 47.1 |
| Auto, effort-first | 8/8 | 24 | 4,125 | $0.1100085 | 48.5 |
| Table, Sonnet only with variable effort | 8/8 | 24 | 3,777 | $0.1051930 | 47.4 |

Seconds sum the coding turns, excluding startup, controls and grading. These are not cash bills. All three arms ran the same model and requested the same starting effort. The small differences in cost and time do not establish a policy advantage. The prior [1.43.0 comparison](router-1.43.0-go.md) used different tasks and ratings.

### What the rehearsal missed

The [loopback rehearsal](router-2-rehearsal.md) supplied `medium / code / reason` for the counter. The candidate selected a higher effort there. The real classifier saw a concrete implementation request, including the instruction to read and edit one file. Its answer was `low / code / produce` on all six counter attempts. Even the retry task was an instruction to implement retry logic, not an agent recovering from failure.

Only `medium / code / reason` with sufficient confidence and eligible ratings can trigger [goal-first startup](../auto-engine.md#goal-first). There were zero qualifying starts in eight goal-first sessions and zero differences in the eight matched Auto pairs. This run cannot show whether a higher effort improves a difficult answer. Keep the defaults. Do not tune the rule to these tasks.

## Method

- The driver verified local checkout `964f06a08f5a595d2bf0bcefe3e64cbd8e97f78d` before each launch. It checked the runtime digest, loaded path, plugin count, engine and temporary profile. This is the unreleased candidate, not the marketplace copy. The manifest version was still 1.43.0.
- Claude Code 2.1.352 used direct personal Max with no overage. Each session had a fresh workspace, only Read and Edit, no MCP servers, and no saved conversation. Only the public starter appeared in the workspace. Jev received clipped synthetic text. Subagent routing and background reviews were off.
- Both Auto profiles used the same balanced catalog of Sonnet 5.5 and Opus 5.5, starting on Sonnet `high`. The Stage 5 ratings were adjusted to Sonnet `high` = 2 and `xhigh` = 2.5 so the startup rule had a qualifying pair. These are experimental inputs, not measured capabilities. The one-model control used the Sonnet tier routes. All arms used the same classifier.
- The run froze the tasks, external tests, order, profiles and driver before the probes. Each [public task](../../experiments/adaptive/checkpoint-cases.mjs) ran twice per arm, in reverse task and arm order on the second repeat. No retries. Each agent received one prompt and made its own edits.
- The grader used a separate container per submission with the [rehearsal constraints](router-2-rehearsal.md#go-controls), an import allowlist and `go test -race`. The tests checked concurrent counter updates, strict numeric parsing, bounded retry behavior and exact report bytes. Every task passed six times. These are public development checks, not the sealed independent evaluation.
- The runner matched the requested starting model to the first response, checked every reported model, and matched request counts to both `/router decisions` and `/router report`. Model replies do not establish the effort the provider used. No tool request was denied.

Each task prompt ended with:

> Work only in solution.go. First read the file with Read, then use Edit to implement the required change. Keep package checkpoint. No other files, tools or commands. Do not add tests, build directives or dependencies. Reply very briefly.

## Accounting

| Phase | Model requests | Jev calls | Input tokens | Output tokens | Claude list-price equivalent |
| --- | ---: | ---: | ---: | ---: | ---: |
| Three addition probes | 9 | 3 | 26,199 | 761 | $0.0350525 |
| Scored sessions | 72 | 24 | 222,460 | 11,881 | $0.3237443 |
| Total | 81 | 27 | 248,659 | 12,642 | $0.3587968 |

The [sanitized receipts](../../experiments/mod-router/results/router-2-go-pilot.json) use the column order in `fields`. A null grade marks a probe. The input count includes cache reads and writes. For each session subtract both from input to find fresh tokens. Multiply fresh tokens by 2, cache reads by 0.1, one-hour writes by 4 and output by 10. Divide by one million. The result matches the CLI for all 27 sessions.

Jev cash cost is unknown. The operator approved a three-arm development pilot with between-turn stopping thresholds. Do not mix these results into the [six-arm independent protocol](../plans/router-2.0/evaluation.md#offline-accounting). A new comparison needs new approval and workloads that exercise the decision under test.
