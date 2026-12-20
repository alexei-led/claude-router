---
worth: yes
where: lib/config.mjs:519
added: 2026-12-14
---
# `$.model.complete` has no engine test on the floor build

Router could classify with the session's own credentials using `$.model.complete`, but has no caller or engine test for
it yet. The 1.40 spike found the symbols in 2.1.332 without running the call. The API documentation from 2.1.346 is not
a contract for the floor build.

On 2026-12-20 a probe Mod and scripted local API ran the call on exactly 2.1.332 and on 2.1.353. A 65-second reply
returned in the same turn without consuming the hook's own time. `timeoutMs` and Esc closed the request. The call raised
no `turn.step`, `turn.complete` or `StopFailure`. The client retried 429, 5xx and a dropped connection twice, added
2,048 to `maxTokens`, and lowered effort to `maxEffortLevel` without reporting the change. A model outside
`availableModels` or a bad `effort` or `maxTokens` made the call throw. On 2.1.332, the call had no `schema` or
`thinking` option and no `model` in the result. These are local host observations, not provider behavior.

The 2.1.348 test kit has no `model` noun on `$`, so an engine test must stub `model.complete`; an unstubbed call fails
with `no implementation for model.complete` (see `experiments/fork-effort-check/README.md`). A stub tests how Router
handles the result, not the host's real call. Add a `test/*.test.ts` engine test for the product caller, including
`timeoutMs` and an abort, once that caller exists. CI runs it on `MIN_CLAUDE_CODE`. Separately verify real provider
latency, quality and billing before relying on them.

Blocks `session-credential-classifier`.
