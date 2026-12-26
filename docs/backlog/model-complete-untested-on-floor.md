---
worth: yes
where: hooks/native-router.mjs:4354
added: 2026-12-14
---
# the `$.model.complete` engine test covers no timeout or abort

The consultant has called `$.model.complete` since 2.1.0, and `test/consultant-native.test.ts` runs that call on the
floor build with a stubbed answer. That test covers neither `timeoutMs` nor an abort; `test/hook-consultant.test.mjs`
covers both against the unit harness only.

On 2026-12-20 a probe Mod and scripted local API ran the call on exactly 2.1.332 and on 2.1.353. A 65-second reply
returned in the same turn without consuming the hook's own time. `timeoutMs` and Esc closed the request. The call raised
no `turn.step`, `turn.complete` or `StopFailure`. The client retried 429, 5xx and a dropped connection twice, added
2,048 to `maxTokens`, and lowered effort to `maxEffortLevel` without reporting the change. A model outside
`availableModels` or a bad `effort` or `maxTokens` made the call throw. On 2.1.332, the call had no `schema` or
`thinking` option and no `model` in the result. These are local host observations, not provider behavior.

The 2.1.348 test kit has no `model` noun on `$`, so an engine test must stub `model.complete`; an unstubbed call fails
with `no implementation for model.complete` (see `experiments/fork-effort-check/README.md`). A stub tests how Router
handles the result, not the host's real call. Add `timeoutMs` and abort cases to the engine test. CI runs it on
`MIN_CLAUDE_CODE`. Separately verify real provider latency, quality and billing before a second caller relies on them.

Blocks `session-credential-classifier`.
