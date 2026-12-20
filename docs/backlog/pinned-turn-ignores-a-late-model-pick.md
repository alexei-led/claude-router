---
worth: later
where: hooks/native-router.mjs:4873
added: 2026-12-20
---
# A pinned Table turn ignores a model pick that lands while its intent is cleared

In Table, `dispatchStep` checks request ownership, then awaits `clearIntent` for a pinned turn and calls `sendRouted` without a second check. A model pick during those state writes turns routing off, but the request still goes out on the pinned route. Found by review, not seen in use; the window is a few state writes.

The earlier backlog item asked to keep a pinned turn's route, so this may be intended. Decide whether a pick made while the request is being sent should win over the pin. If it should, check `next.current()` again after `clearIntent`, with a pinned case in the `beforeRequest` test of `test/hook-activity.test.mjs`. Shadow and unpinned Table turns already send the original request.
