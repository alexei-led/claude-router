---
worth: later
where: lib/config.mjs:45
added: 2026-12-20
---
# the cache reach is counted in requests, but the API counts positions

Router treats a Claude cache as found again for up to six requests on other models (`EXPLICIT_LOOKBACK`). The API looks
back 20 positions from a cache mark. A run of tool calls, or of tool results, is one position; each thinking or text
block is one too.

In a loopback probe on Claude Code 2.1.332 and 2.1.353, the window covered about 4 or 5 requests when each step had
thinking, text and a tool call, and 7 or 8 when it had only a tool call. In one recorded comparison, returns after 5 and
6 requests read almost nothing, and one after 3 read its whole old prefix.

In the tested requests, a switch of model or effort left the tools, system prompt and earlier messages unchanged. This does not identify which prefix was cached or establish the cause of a live miss.

Effect today: a return after 5 or 6 requests can be priced as a cache read and then cost a full write. The effect on
decisions is small, because price moves the support bar by a few hundredths at most.

What settles it: a live test with detours chosen by position count. Then count positions from the transcript instead of
requests. Open as well: effort changes on Opus 5.5 missed the cache twice in two, while Sonnet kept it 88 times in 88.
The client sends the same kind of change for both models.
