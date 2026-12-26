---
worth: yes
where: lib/replay-trace.mjs:14
added: 2026-12-26
---
# tests do not notice a changed retention limit, size cap or threshold boundary

A fault check ran the unit suites (without the UI, hook, route, config and policy files) against one changed line at a
time. These changes passed, both before and after the suite was trimmed:

- `TRACE_SESSION_BYTES` doubled, and `TRACE_RETAIN_MS` 30 days changed to 31 (`lib/replay-trace.mjs`);
- `MAX_RECORDS` raised a hundredfold, and the `RETAIN_DAYS` cutoff made exclusive (`lib/usage.mjs`);
- the failure lookback filter in `repeatedFailure` removed (`lib/facts.mjs`);
- `>= heavyMass` changed to `>` (`lib/subagents.mjs`);
- the cache lifetime and lookback comparisons moved by one (`lib/cache-loss.mjs`);
- `WEEKDAY_SPAN` doubled in `backText` (`lib/holds.mjs`).

The store limits matter most: nothing fails when a session may hold twice the bytes. A fix adds a row at the exact
boundary to the existing test of each limit, with the number written out, not read from the constant.
