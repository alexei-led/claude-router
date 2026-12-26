---
worth: later
where: hooks/native-router.mjs:5309
added: 2026-12-26
---
# a model Claude Code's own fallback answered for stays in routing

On 2.1.353 a subagent whose model gets a 404 is sent again on a fallback model by Claude Code itself. When the
fallback answers, Router sees a `turn.step` with no reply and then one with a reply, and no `StopFailure` is expected.
It holds nothing, so the next subagent can be routed to the dead model again and lose one request before the fallback.

A step does not say why a request got no reply: a sleep, a lost connection and an abort look the same, and those must
hold nothing. What would settle it: a real-client run showing which events carry the error of a request the fallback
recovered from.
