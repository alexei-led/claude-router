# Delegating a hard step

A prototype for [the backlog item](../../docs/backlog/a-hard-step-switches-the-main-model-instead-of-delegating.md): when
a step is hard, is it cheaper to switch the main model, or to keep it and give the step to a fresh subagent on the
stronger model? It changes nothing in Router and calls no model.

```sh
node experiments/delegate/delegate.mjs --days 3650 experiments/delegate/fixture   # synthetic
node experiments/delegate/delegate.mjs [--days N] [--base sonnet] [--strong opus] [projects dir ...]
```

Options, in tokens: `--start` (a fresh subagent's first prompt), `--brief`, `--result`, `--reread` (what the subagent
needs on top of `--start`: a longer brief and files read again). The output is aggregate rows only, and it describes
your own usage: keep it to yourself.

## What is compared

A hard turn is a run of main requests on `--strong` between two main requests on `--base`, inside one user turn and
with no compaction. A manual `/model` switch counts too: transcripts do not say who switched.

| | Switch the main model | Delegate |
| --- | --- | --- |
| Source | the transcript's own token counters | modeled |
| Stronger model | the recorded requests, then the first request back | a subagent: cold 5m write of `start + reread`, then the recorded growth and output |
| Main model | the recorded return, with whatever it hit | writes the brief, gets `result`, passes it on; reads its cache if the wait was within its TTL |

Both arms are priced at the list prices in `lib/prices.mjs`. The first request back is counted without its output.

Columns: `delegate cheaper` is the share of turns; `delegate/switch` is the ratio of summed cost; `with carry` also
credits the later requests that read a smaller main context; `cheaper at extra=context/2` is the share of turns still
cheaper when the brief and the files read again come to half of the main context.

## Drop rule

Drop the idea if any of these holds:

1. A paired live run grades the delegated answers lower.
2. Delegating is not cheaper on most of the turns it would be used for.
3. The subagent needs a brief and files read again of about half the main context or more.

## Result, 2026-12-27

The synthetic fixture (one three-request turn on a 101k context): delegating costs 48% of switching.

Offline, on one developer's transcripts, 120 days, Sonnet to Opus, default options. Token counts only:

| Requests in the turn | Turns where delegating is cheaper | Delegate / switch, summed | Still cheaper at extra = context/2 |
| --- | --- | --- | --- |
| 1-6 | about a quarter | about 65% | about a quarter |
| 7-20 | over 90% | about 55% | about 80% |
| all | under half | about 60% | under 40% |

- **Short turns: drop.** Most are cheaper switched (rule 2). The summed ratio is below 100% because a minority of large
  switches costs much more than the many small ones save. A plausible reason, not checked: the stronger model's cache
  was still warm from a turn shortly before.
- **Turns of 7 or more requests: not dropped on cost.** Quality (rule 1) and the real brief (rule 3) are open.
- Router does not know a turn's length when it starts, so this does not yet give a rule it could apply.
- The result moves with the unmeasured inputs: with `--start` from 15k to 100k the summed ratio runs from about 45% to
  about 75%, and with `--reread` from 0 to 60k from about 50% to about 75%.

## Limits, and what only a paired live run can show

- **Quality.** The counts say nothing about it. The subagent does not see the conversation, so it can miss a constraint
  the main model knows, and the main model sees only its result. Run the same hard tasks both ways from the same
  checkpoint and grade the outcomes blind.
- **The real brief and rereads.** The model assumes the same requests and output as the recorded turn. A subagent may
  take more requests to find what the main context already held, or fewer on a small context.
- **Latency** and whether the main model delegates well when asked.
- Server-side cache hits are not guaranteed. The delegate arm assumes a main cache hit inside the TTL.
- The default `--start` is the median first prompt of the recorded subagents that did not read most of it from a cache
  (which leaves out forks). It already holds a typical brief.
