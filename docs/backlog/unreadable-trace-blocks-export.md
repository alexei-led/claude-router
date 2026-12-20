---
worth: yes
where: hooks/native-router.mjs:728
added: 2026-12-14
---
# an unreadable trace prevents its session from saving new trace events

`/router trace export` now skips unreadable records and exports the readable ones. In the session that owns an
unreadable record, `mergeHeld` throws `conflict` on each flush, so new events are not saved while the record is unreadable.

Decide whether to replace the unreadable record or leave it in place and report that the session cannot save its trace.
