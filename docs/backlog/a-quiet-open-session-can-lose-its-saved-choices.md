---
worth: later
where: hooks/native-router.mjs
added: 2026-12-27
---
# a session left open and quiet for more than a day can lose its saved choices

A start prunes the saved mode, `/router mode` and setup of all but the 100 newest sessions. It keeps those of a session named by a `seen:` key or a usage record of today or yesterday (`markSeen`, `seenSessions`). A session left open with no turn for longer is not named, so with more than 100 newer sessions its keys go. It keeps its choices in memory, and loses them at `/reload-plugins` or a resume. The same holds for a resume that lands between a delete's listing and the delete, as `$.store` has no conditional delete. Read from the code. A report of a lost choice would settle it: a fix then names open sessions from a timer as well.
