---
worth: yes
where: lib/wire-effort.mjs:12
added: 2026-12-20
---
# the effort hold misses older Claude Code clients

On a tool step, Claude Code keeps the effort of the turn's first request. Router models this only from 2.1.348 (`WIRE_EFFORT_FROM`).

An earlier first-party-path local probe (not re-run since) with a dummy key and other network blocked confirmed the hold on 2.1.332 as well as 2.1.353. Router can therefore record an effort change on a 2.1.332 tool step that did not happen. The builds between 2.1.332 and 2.1.348 were not probed.

Check the remaining builds before changing the version limit. The test harness runs the oldest supported version by default, so removing the limit changes what many hook tests see. Update the effort paragraph in `docs/routing.md` with the change.
