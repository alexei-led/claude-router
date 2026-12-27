---
worth: yes
added: 2026-12-27
---
# the cache expires while a long tool runs

Picked for 2.4.0, only after a live check. A subagent's cache lasts 5 minutes and the main thread's 1 hour on a plan;
a tool that runs longer makes the next request write the whole context again. In a 30-day replay of transcripts, pings
only while a tool runs recovered about 1% of input cost and spent a small part of that.

Ping only for machine waits, with a cap, and stop when the tool ends. Unchecked: whether a `$.model.fork` read renews
the main thread's 1h entry (the fork's own mark is 5m), whether `$.model.complete` with `from.agentId` renews a
subagent's, how pings count against a plan quota, and that both calls work on `MIN_CLAUDE_CODE`.

Pings while the user is away are a separate, opt-in question: they cost almost as much as they save. Claude Code
already compacts an idle conversation above 200K after about an hour (`idleCompaction`), so measure the two together.
Predicting the length of a wait and a 1h cache for all subagents did not pay in replays.
