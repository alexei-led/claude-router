---
worth: yes
where: lib/auto-engine.mjs:1033
added: 2026-12-29
---

# a polling session never moves to a cheaper model

A session that only repeats a scheduled check (a review watcher, one tick every 15 minutes) reads as one endless task.
Auto holds a cheaper route of equal capability with `downgrade-held` until a checkpoint, and such a session never
reaches one.

Seen on 2026-12-29 with 2.4.2 on the `flex` profile, after DeepSeek was added and the plugin reloaded: the 14:12 tick
targeted `deepseek@high` (0.002 to 0.042 USD), continuation was 0.94, and it stayed on `sonnet@high`. With a five-minute
cache lifetime each tick finds the cache cold, so staying writes about 165K tokens again (about 0.41 USD) and protects
nothing.

A fix could count a cold incumbent cache at the start of a turn as a safe point for a move at equal capability. It must
keep the hold for a move to a weaker route, and for a turn that continues unfinished edits.
