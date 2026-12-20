---
worth: yes
where: hooks/native-router.mjs:3987
added: 2026-12-20
---
# a subagent's 404 holds the host's fallback model, not the model that failed

On 2.1.353, when a subagent on `claude-opus-5-5` gets a 404, Claude Code tries `claude-opus-5` by itself before it gives
up. `stepAgent` stores the model of every agent request in `agentRequests`, so the fallback overwrites the first one, and
`failedRequestOf` holds the fallback.

Seen with a scripted local API that answered 404 to both: `/router holds` showed `claude-opus-5 (model)`. Opus 5.5 stayed
in routing, so the next subagent went to it and all four requests failed again. 2.1.332 does not fall back and holds
`opus`. The main conversation is not affected on either version: it did not fall back, and `opus` was held.

A fix must keep these:

- Hold the model whose request failed first in that agent's turn. If the fallback failed too, it may be held as well.
- When the fallback answers, the first model still failed. No `StopFailure` is expected then; check what Router sees.
- A failure on a later request, after good replies, holds the model of that request.
