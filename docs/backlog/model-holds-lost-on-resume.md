---
worth: later
where: lib/failover.mjs:257
added: 2026-11-22
---

# model holds do not survive a resume

An account hold outlives the session, but a model hold lives only in the session's loop, so `claude --continue`
sends the next turn to the model that just failed. A resumed agent also keeps the model of its first spawn; a hook
can only refuse that resume, not change it.

Unknown: whether a model outage often outlasts a restart. If it does, persist model holds the way account holds are
stored; if not, one failed request after a resume is cheaper than another store record.

What the code says (checked 2026-12-20 on `fix/selection-quality`):

- The holds are read and written in the loop: `readHolds` (`hooks/native-router.mjs`, near line 7385) and `writeHold`,
  where a lost loop write throws (near line 7424). Account holds are `holds/<account>` in `$.store` (`accountHoldsOf`, near line 7304).
- Expiry is not the blocker. A model failure always gets a finite `until` from `failureHold` (`lib/failover.mjs`, the
  availability branch: base times two per retry, capped at `HOLD_CAP_MS`), so a persisted model hold is bounded.
- Scope has a candidate. A `$.store` key that includes the session id would not reach another session. A live run on
  2026-10-13 saw `--continue` keep the session id: the loop and view restarted, the usage record did not. It was not
  repeated on 2026-12-20, so confirm it before relying on it.
- Cost is the open part. Each `$.store.get` re-reads and parses the whole file (CONTRIBUTING, "Lessons from review").
  A session-keyed model hold adds one read to every turn that routes, unless it is read only while a model is held.
  Nothing has measured that read on a realistic store.

To settle it: count how often a model hold still ran when a `--continue` restarted a session (the decision rows and the
usage record keep session ids), and time one `$.store.get` on a store of the size seen in use. A fix must keep
`turn.step`, `ui.render` and `session.start` free of store reads, and must end each hold at its own `until`.
