---
worth: later
where: lib/replay-trace.mjs:55
added: 2026-12-26
---
# a shadow trace records no source for a project override or local file mode

`resolveRoutingMode` (`lib/modes.mjs`) can answer `project preference` or `project local`. The trace's `routingMode`
keeps only `session`, `setup`, `project`, `profile` and `default`, so those two are stored as null. It matters once
replay or a report reads the source; nothing does now.
