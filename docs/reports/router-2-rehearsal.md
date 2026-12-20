# Router 2.0 candidate: local validation

On 18 December 2026, Claude Code 2.1.332 and 2.1.352 sent the same model and effort in all 48 matched sessions per version. The first version is the minimum supported host. Both used the checkout, not the installed marketplace copy. The manifest still says 1.43.0 until release.

**The test checks dispatch, not answer quality.** A loopback server supplied classifier answers, requested a read of the starter file and returned `OK`. No paid provider ran. The [Go checks](#go-controls) ran separately. They did not grade an agent.

## Requests

Each client ran four [public tasks](../../experiments/adaptive/checkpoint-cases.mjs) with six configurations and two repeats. Each task used a seeded order and the reverse order. Every cell used a fresh home and session, with Read as the only tool and no MCP servers. Each session made two model requests, one before and one after the tool. Fixed used no classifier. The other five configurations each made one classifier call per session. That gives 96 model requests and 40 classifier calls per client.

The table shows the effort sent on **both** requests. All replies identified Opus 5.5.

| Task | Scripted advice | Table | Classic Auto | Effort-first | Goal-first | Fixed | One model |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Concurrent counter | Medium, code, reason | medium | medium | medium | xhigh | xhigh | medium |
| Parse limit | Medium, explore, reason | medium | medium | medium | medium | xhigh | medium |
| Retry | High, code, reason | xhigh | xhigh | xhigh | xhigh | xhigh | xhigh |
| Report | Medium, code, produce | medium | medium | medium | medium | xhigh | medium |

Only the counter changed the starting effort between the two opt-in policies. The retry case started the multi-model configurations on Haiku and required escalation. Fixed used routing off. The one-model control used Opus tier routes. The launcher disabled experimental betas for the client. This does not test the provider's actual effort or the accuracy of advice.

The [record](../../experiments/mod-router/results/router-2-rehearsal.json) stores the identical rows once. The minimum-host run used the harness before its commit. Both runs verified the same runtime digest and fixture digest. The checkout check covers the plugin manifest, hooks, libraries and types against local Git. It does not authenticate a release or prove the absence of machine policy.

## Go controls

All four reference solutions passed `go test -race`. Each broken starter failed its named test. A build failure, timeout or missing verdict stops validation. Each of the eight jobs used a new, unprivileged, read-only container with no network, host mounts, added capabilities or provider credentials. The grader checks Docker settings before startup and verifies the effective limits inside the container: two CPUs, 1,200 MiB of memory and 128 processes. Each test has a 10-second timeout. The client allows 90 seconds for a job including compilation.

This checks the public fixtures only. It does not certify a sandbox for arbitrary submitted code or expose any independent test material.

## Reproduce

Run in a trusted checkout. The first command requires a clean runtime tree at the revision you intend to test. Use `CLAUDE_NATIVE_BIN` to select a specific installed Claude Code executable. The second command requires a local Docker Unix socket, cgroup v2 and the exact Go image in the [grader](../../experiments/adaptive/checkpoint-grader.mjs). It never pulls an image.

```sh
node experiments/mod-router/scripts/provider-acceptance.mjs --rehearse "$(git rev-parse HEAD)"
node --input-type=module -e "import {verifyCheckpoints} from './experiments/adaptive/checkpoint-grader.mjs'; console.log(verifyCheckpoints())"
```

The local server checks request order, model allowlists, counts, time and synthetic token and price ceilings before replying. These are **not** controls on a paid endpoint. The [independent trial](../plans/router-2.0/evaluation.md#independent-trial) needs separate authorization, external grading and enforceable provider limits.
