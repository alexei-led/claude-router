---
worth: yes
where: lib/keep-warm.mjs:1
added: 2026-12-27
---
# the cache expires while a long tool runs

Shipped for the main thread while a tool runs (`keepWarm`, [configuration](../configuration.md#keeping-the-cache-warm)).
Left:

- **Subagent threads.** A subagent's cache lasts 5 minutes. `$.model.fork` reads the main thread only; whether
  `$.model.complete` with `from.agentId` renews a subagent's cache is unchecked.
- **Waits for the person.** Pings while the user is away cost almost as much as they save, so they are a separate,
  opt-in question. Claude Code already compacts an idle conversation above 200K after about an hour
  (`idleCompaction`), so measure the two together. After a permission prompt the pings wait for
  the next tool in the list, even if the person has answered. An MCP tool that waits for the person without an
  elicitation cannot be told from a working one.
- **Measure the effect.** In a 30-day replay, pings only while a tool runs recovered about 1% of input cost and spent
  a small part of that. Unchecked live: that a fork's read renews a 1h entry (the fork's own marks are 5m; only the 5m
  case was probed), how pings count against a plan quota, and that a long `tool.run` hook keeps the tool's behaviour.
