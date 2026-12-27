---
worth: later
where: hooks/native-router.mjs
added: 2026-12-27
---
# a session left open and quiet for more than a day can lose its saved choices

A start prunes the saved mode, `/router mode` and setup of all but the 100 newest sessions. It keeps those of a session named by a `seen:` key of today or yesterday, by the UTC day (`savedMode`, `markSeen`, `seenSessions`). A session left open with no turn for longer is not named, so with more than 100 newer sessions its keys go. It keeps its choices in memory, and loses them at `/reload-plugins` or a resume.

A resume during another start's pruning has a smaller gap. The `seen:` key is written from a zero-delay timer, after the resume has read its mode, so the pruner can list the store and delete the choice between the read and that write. The same holds for a delete that follows a listing made just before the write, as `$.store` has no conditional delete.

A session still running 2.4.0 or older writes no `seen:` key, so a start of a newer version can prune its choices once 100 newer sessions exist.

Read from the code. A report of a lost choice would settle it: a fix then names open sessions from a timer as well, and writes the key before the read's result is used.
