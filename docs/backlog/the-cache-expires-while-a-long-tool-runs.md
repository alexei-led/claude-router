---
worth: yes
where: lib/keep-warm.mjs:1
added: 2026-12-27
---
# the cache expires while a long tool runs

Shipped for the main thread while a tool runs (`keepWarm`, [configuration](../configuration.md#keeping-the-cache-warm)),
with a partial saving. Measured on 2026-12-27 (Claude Code 2.1.332 and 2.1.358): `$.model.fork` leaves out the pending
reply and marks no cache on its last message, so a ping reads and renews only up to an earlier cache mark (65,329 read,
14,033 uncached in one run).
Left:

- **The newest part.** It is sent at the input price and written again by the next request. Renewing it needs the engine
  to let a fork mark its last message, or to carry the pending reply.
- **A first request.** One that read nothing from the cache gets no ping, though a ping might read the system prompt and
  tools it wrote. The estimate has no measure of that part.
- **What would have stayed warm anyway.** The price rule counts the whole renewed part as saved. Without a ping the
  next request still read 12,159 tokens in one run, so the real saving is smaller than the rule assumes.

- **Subagent threads.** A subagent's cache lasts 5 minutes. `$.model.fork` reads the main thread only; whether
  `$.model.complete` with `from.agentId` renews a subagent's cache is unchecked.
- **Waits for the person.** Pings while the user is away cost almost as much as they save, so they are a separate,
  opt-in question. Claude Code already compacts an idle conversation above 200K after about an hour
  (`idleCompaction`), so measure the two together. After a permission prompt the pings wait for
  the next tool in the list, even if the person has answered. An MCP tool that waits for the person without an
  elicitation cannot be told from a working one.
- **Measure the effect.** In a 30-day replay, pings only while a tool runs recovered about 1% of input cost and spent
  a small part of that; it assumed a ping renews the whole prefix, so the real figure is lower. Unchecked live: that a fork's read renews a 1h entry (the fork's own marks are 5m; only the 5m
  case was probed), how pings count against a plan quota, and that a long `tool.run` hook keeps the tool's behaviour.
