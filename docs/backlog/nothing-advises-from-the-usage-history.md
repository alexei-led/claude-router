---
worth: yes
added: 2026-12-27
---
# nothing tells a user what their own history says would save most

Picked for 2.4.0. On 2026-12-27 a manual read of 30 days of transcripts found larger savings in context size than in
routing: most main-thread input cost came from requests above 300K tokens. Router reports what routing did, not what to
change.

A "cost doctor" reads history and only advises: a compaction window that is too large, cache written again after it
expired, costly model switches, and work that could go to a subagent. Start as a script under `scripts/`. Whether a Mod
can read transcripts is not checked; the usage records in `$.store` may be enough for part of it. Drop it if the advice
only repeats the obvious. Name it so that nobody reads it as Claude Code's advisor.
