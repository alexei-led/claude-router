# Stage 8: independent hard-step development screen

This adapter is **not authorization to run a session**. It reuses the Stage 7 runner and its receipt, provenance, isolation, quota and stop checks. It does not alter the Stage 7 record. Freeze a new plan in a new output directory; never reuse a Stage 7 plan or outputs. A live run needs a separate owner decision on provider, outbound data, budget, quota, time, and the between-turn stop limits.

The [first screen](../../reports/stage8-screen.md) stopped after the installed Claude Code binary changed during grading. Do not resume that plan. For a new screen, freeze the standalone Claude Code 2.1.353 executable into the private output directory. The runner creates an owner-only, read-only executable copy and checks it against the approved manifest before launch and after grading. It does not install it or change the global client.

## Cells

Use the public, pinned Stage 4 ledger base. Each scored cell has a fresh workspace and conversation: one short read-only Sonnet lead-in, then exactly one original hard-step prompt. Reject a lead-in without a successful `Read` of the workspace's `go.mod` or the correct module name in the answer. Also reject edits or any non-Sonnet reply. The grader runs outside the agent workspace. Grading assets and reference solutions must never enter it. The container is the only place Go executes.

| Arm | Configuration |
| --- | --- |
| Control | Sonnet-only Table with variable effort |
| Session | Session Auto, Sonnet and Opus |
| Candidate | Episode Auto, same catalog and settings as Session |

There is one separate probe per arm, then one scored cell for each of two tasks and three arms, in a frozen task-specific order. Each cell starts from the clean base; step 2 does not inherit step 1. The public prompt requires `Cents`, which is present in the base, and a new specification section, which is absent. The public scenario says the sequential step-2 reference is re-cut for text context, not a semantic dependency. Standalone Docker controls passed on the pinned Go image: step 1 reference 7/7 and broken starter 0/7; step 2 reference 9/9 and broken starter 0/9. The broken starters failed to build, as expected for missing APIs. Neither control timed out. The ordinary reference helper constructs the sequential state for step 2, so the standalone control uses only the selected step's reference inside the container. Do not expose assets to the agent. Stop if either control is missing or fails.

The high-tier coding contrast is observed, not forced. Record classifier tier, requested pair, sent and responding model, requested effort, grade, failed work, classifier calls, cost, and active/wall time. If a prompt is not classified `high`, the starting pair is not `xhigh`, or Session does not first send Opus while the relevant candidate or control sends Sonnet, report that task as **inconclusive for this contrast**. For the candidate, count Sonnet xhigh only with the `effort-step` decision. The development catalog rates it 2.5 for code. The bundled 1.5 rating does not qualify. A Sonnet-only success and a different Episode path do not isolate a single decision when other choices or generated work differ. No observed difference is not a win. Do not infer actual effort from the provider response.

## Safety and accounting

Use an owner-only output directory outside all checkouts. Each of the nine sessions needs a fresh independent opening quota reading after the previous session finishes, plus the existing rate checks after turns. A low reading cannot override an earlier stop in the same window. First run the offline `controls` operation to save a new control record in the output directory; freeze and each launch require that record to match the workload tree, pinned image and grader code. This local record is not independently signed. A numbered launch also requires an approved frozen plan digest, matching source/client/workload hashes, and complete prior cells. Reject an incomplete cell; preserve partial numeric evidence and unknown charges. The Stage 7 limits apply: $24 list-price equivalent total, $5 per scored session, $0.50 per probe, 500 requests, 40M input tokens including cache, 600k output tokens, 75 classifier observations and 90 minutes. These are **between-turn stops, not hard in-flight caps**. A turn can cross a limit before control returns. Unknown classifier cash cost stays unknown. Do not call subscription equivalents cash, infer a cold cache from a fresh workspace, or claim cache reuse from workspace isolation.

One observation per arm and task is a development screen, not evidence of equal quality, a measured failure probability, a cutover decision, or release readiness. A later independent trial requires separate authorization and a sealed evaluation. No automatic retry or mixing of attempts is permitted.

## Local checks

The adapter shares `stage7-run.mjs`; `stage8-screen.test.mjs` checks only the screen matrix (its probes, cells, lead-in and arm profiles), without launching a client. Run the project's test suite before proposing a trial. The Docker control results above are separate from these unit tests. End-to-end session isolation remains a prerequisite, not a result of either check.
