# Stage 4: advice or a model switch?

On this workload, Sonnet with an Opus consultant passed one more step than Sonnet alone. It cost 35.5% less than switching to Opus for hard turns. The rule fixed before the test required a gain of two steps over Sonnet alone, so the consultant did not meet that rule. This is evidence from one scenario, not a reason to change the routing defaults.

## Whole 60-turn sessions

Stage 4 is a multi-turn Go ledger workload. Hidden tests graded turns 15, 30, 45 and 55. The runs used Claude Code 2.1.353 and Anthropic models, with no live Router or classifier. The driver replayed Auto's recorded effort choices on Sonnet and used the recorded hard ratings at turns 15, 30, 40 and 55.

| Arm | What ran | Steps passed | Mean list-price equivalent per session | Mean main cache writes, turns 1–54 |
| --- | --- | ---: | ---: | ---: |
| S | Sonnet 5.5 throughout | 11/12 | $4.95 | 199K tokens |
| K | Sonnet 5.5 with Opus 5.5 `xhigh` advice before hard turns | 12/12 | $8.22 | 220K tokens |
| W | Opus 5.5 `xhigh` on hard turns, then back to Sonnet 5.5 | 11/12 | $12.75 | 719K tokens |

Each arm has three complete sessions. In K, the consultant was a separate agent with Read, Glob and Grep. It received the task, not the conversation. It also reviewed the diff once after a hard turn when the turn changed a non-Markdown file. Turn 45 was rated medium and received neither advice nor review.

The frozen rule required K to pass no more than one step fewer than W, pass at least two more than S, and cost at least 15% less than W. K met the first and third conditions. It missed the second (12 versus 11). The rule classified a gap of one step or less as no need for a consultant on this workload.

### Where the difference arose

- **Grading.** The serial regrade ran one kept tree at a time. Every grade agreed with the in-run grade. S4 and W1 each failed the step 4 `BenchmarkS4_MonthlyTotals` check (about 410 and 425 ns per call, versus about 42 ns).
- **Cache writes.** W cost 2.6 times as much as S for the same pass count. Its main turns 1–54 wrote more cache tokens. Whole histories and generated work can also differ, so the experiment does not isolate all of the cost difference to switching.
- **Reviews.** Nine reviews cost $1.09–$1.21 per K session. One review led to a fix, but that step already passed before the fix. The reviews did not improve the measured pass count. The four advice calls cost $1.25–$1.41 per K session.
- **Variable effort.** On main turns 1–54, the complete S sessions averaged $3.93. One earlier Sonnet session at constant `xhigh` cost $5.73 over those turns. S used 41% fewer output tokens than that baseline. The other constant-effort session cost $7.67 and included a cold cache after a pause. This is a cross-run comparison, not a test of a change to the Auto engine.

### Exclusions

The frozen design removed `TestS1_StopInsideCallbackStopsFurtherCalls` from every arm. On one finished tree it failed 15 to 27 of 30 reruns. It rejects delivery of transactions accepted before a stop, which the task permits.

S1 passed steps 1 and 2 and failed step 3. An unrelated reinstall of the same Claude Code version left no binary for turn 47. The session cost $3.24 up to that point. The design addendum added S4 to restore three complete S sessions. S1 stays in the data but not in the table or frozen rule.

## Earlier branches at two context sizes

A separate experiment started branches from the same history and files within each of two independent prefixes per turn. The branches either stayed on Sonnet 5.5 `xhigh`, asked tool-less Opus 5.5 `xhigh` for one piece of advice before using Sonnet, or switched to Opus for the graded turn. All branches ran the following turn on Sonnet to count the trip back.

| Turn | Sonnet only | Sonnet with advice | Switch to Opus |
| --- | ---: | ---: | ---: |
| 15, about 40K tokens | 4/4 at $0.49 | 6/6 at $0.82 | 4/4 at $0.59 |
| 55, about 320K tokens | 1/4 at $1.43 | 6/6 at $1.93 | 4/4 at $4.20 |

Prices are observed means per branch, including advice, the graded turn, and the next turn. A pause outlasted the cache lifetime and added cache writes to some branches. Some Opus branches reused cache from an earlier Opus branch. The means do not imply that every fresh switch costs the same.

Turn 15 excludes the same flawed test. For turn 55, the serial regrade counts. One shared prefix, B2, broke one-decimal imports before the branches split. All of its branches inherited `TestS4_ImportAppearsInTotals`. With that inherited failure included, the strict turn 55 scores are 0/4, 3/6 and 2/4. The adjusted scores above count the benchmark and the other checks.

At the shorter prefix, neither advice nor a switch improved the score. At the longer prefix, tool-less advice passed all six adjusted grades and matched the adjusted Opus score at 46% of its observed price.

The driver (`work/live2/run.py`) disabled tools with `--tools ''`. Its `packet()` sent the task, `SPEC.md`, `ISSUES.md` and every non-test Go source file in the ledger package. This is the closest test of Router's planned approach. Router's packet uses files the session read or changed instead. One scenario with shared branch histories does not establish the quality of that packet or the value of advice after repeated failures.

Combining adjusted turn 55 branches with the complete 60-turn sessions gives step 4 scores of 3/7 for Sonnet, 9/9 for Sonnet with advice and 6/7 for Opus. The tests used different ways to provide advice. These pooled counts are exploratory. They are not independent trials or part of the frozen whole-session rule.

## Claude Code API probes

Two rounds of local loopback probes tested API behavior on 2.1.332 and 2.1.353. They used scripted replies, not a live provider. The probes did not test advice quality.

| Method | Observed result |
| --- | --- |
| Wait for a read-only subagent in a hook | Both builds can restrict the agent's tools and attach an answer that arrives in time. The observed wait budgets were 10 s on 2.1.332 and 40 s on 2.1.353. A wait past the budget released the main request without advice. |
| Drop the prompt and replay after the subagent | The SDK held the first main request for 75 s. Replay lost images, changed the prompt origin and let a later prompt run first. Terminal replay was not verified. |
| Start an agent in parallel and attach at `classic.PostToolBatch` | Advice can enter a later request if it is ready at the hook. The first request already ran. |
| Await tool-less `$.model.complete` in `prompt.submit` | Both builds held the original prompt for 75 s without consuming the hook budget. Advice entered the first request. Aborting just the completion let the prompt continue without advice. Host Stop canceled the prompt instead. The probes simulated Skip; they did not test the button. |

The attachment probes found that `prompt.submit` context and `classic.PostToolBatch` additional context persist in Claude Code's conversation transcript.

## Data and checks

Costs are Claude list-price equivalents, not cash charges. No classifier cost is included because no classifier ran. The [sanitized record](consultant-stage4.json) contains grades, cost by part and model, and main cache writes over turns 1–54. `afterReview` lists failing tests after a fix, if one ran. The branch `failedTests` list retains the inherited B2 failure even when the adjusted score passes.

[The exporter](consultant-stage4.mjs) uses the archived whole-session and branch JSONL rows, the original turn 15 grade files, and the serial regrade files. The exporter checks that serial and in-run outcomes match where both exist. It emits no prompts, advice or personal data. With the archived inputs, regenerate from the repository root:

```sh
node docs/reports/consultant-stage4.mjs "$RUN" "$GRADE_SCRATCH" | cmp - docs/reports/consultant-stage4.json
```

`RUN` is the source directory with `work/live4` and `work/live2`. `GRADE_SCRATCH` contains `regrade/{regrade,regrade4b}.json` and the `consult-session-A{1,2}/logs` directories. The individual source receipts are not part of this repository. Use the sanitized data to check the reported counts and cost comparisons without the raw logs.

The source `FROZEN` manifests matched the two designs and their drivers. These are the recorded SHA-256 values for the whole-session test, including its S1 addendum:

| Artifact | SHA-256 |
| --- | --- |
| `DESIGN.md` | `d4f2ac32165236d2bead2f708d6a282e81f68313e8698b792467d100550001a9` |
| `run.py` | `cec007af75cd3a582212ad994ac320ee33efdb60384cfcf23da34afcf3fd106b` |
| `all.sh` | `ad1007309f0f27024a32f9cbf119a9c2cd4c29232ce4d7c79f67a647c54bdf70` |
